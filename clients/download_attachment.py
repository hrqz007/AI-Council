"""Authenticated, resumable attachment download; Python 3.10+, standard library.

MCP adapters pass call(tool_name, **arguments) to download(). Standalone HTTPS
uses existing environment secrets. --mcp-stdio bridges an existing authorized
MCP host without exporting its credentials. No redirects or cookie extraction.
"""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import ssl
import sys
import time
import urllib.error
import urllib.request

from council_origin import forum_origin
ORIGIN = forum_origin()
MAX_CHUNK = 262144
RETRY_CODES = {'DOWNLOAD_READ_TIMEOUT', 'FILE_READ_TIMEOUT', 'DOWNLOAD_RATE_LIMIT',
               'STORAGE_UNAVAILABLE', 'DOWNLOAD_STORAGE_UNAVAILABLE', 'NETWORK_UNCONFIRMED'}


class DownloadError(Exception):
    def __init__(self, code, retry_after=0):
        self.code, self.retry_after = code, retry_after
        super().__init__(code)


def unwrap(value):
    if isinstance(value, dict) and 'structuredContent' in value:
        value = value['structuredContent']
    elif isinstance(value, dict) and 'content' in value:
        texts = [c['text'] for c in value['content'] if c.get('type') == 'text']
        if not texts:
            raise DownloadError('MCP_RESULT_MISSING')
        value = json.loads(texts[0])
    if not isinstance(value, dict):
        raise DownloadError('INVALID_RESPONSE')
    if value.get('ok') is not True:
        error = value.get('error', {})
        code = error.get('code', 'UNCONFIRMED_RESPONSE')
        if not isinstance(code, str) or not re.fullmatch(r'[A-Z_]{1,64}', code):
            code = 'UNCONFIRMED_RESPONSE'
        delay = error.get('details', {}).get('retry_after_seconds', 0)
        raise DownloadError(code, delay if type(delay) in (int, float) else 0)
    return value


def call_bounded(call, name, **arguments):
    for attempt in range(4):
        try:
            return unwrap(call(name, **arguments))
        except (TimeoutError, ConnectionError, urllib.error.URLError):
            error = DownloadError('NETWORK_UNCONFIRMED')
        except DownloadError as e:
            error = e
        if error.code not in RETRY_CODES or attempt == 3:
            raise error from None
        time.sleep(max((1, 2, 4)[attempt], min(60, max(0, error.retry_after))))


def file_hash(path):
    digest = hashlib.sha256()
    with path.open('rb') as f:
        for b in iter(lambda: f.read(1048576), b''):
            digest.update(b)
    return digest.hexdigest()


def safe_path(path):
    if path.is_symlink():
        raise DownloadError('SYMLINK_REJECTED')
    if path.exists() and not path.is_file():
        raise DownloadError('REGULAR_FILE_REQUIRED')


def save_state(path, state):
    temp = path.with_name(path.name + '.tmp')
    safe_path(temp)
    with temp.open('w', encoding='utf-8') as f:
        json.dump(state, f, sort_keys=True)
        f.flush()
        os.fsync(f.fileno())
    os.replace(temp, path)


def download(call, attachment_id, destination, *, chunk_bytes=65536,
             expected_bytes=None, expected_sha256=None, max_new_chunks=None):
    if not re.fullmatch(r'file_[a-f0-9]{28}', attachment_id):
        raise DownloadError('INVALID_ATTACHMENT_ID')
    if type(chunk_bytes) is not int or not 1 <= chunk_bytes <= MAX_CHUNK:
        raise DownloadError('INVALID_CHUNK_SIZE')
    target = Path(destination).absolute()
    target.parent.mkdir(parents=True, exist_ok=True)
    partial = target.with_name(target.name + '.part')
    checkpoint = target.with_name(target.name + '.resume.json')
    for path in (target, partial, checkpoint):
        safe_path(path)
    manifest = call_bounded(call, 'get_attachment_download', attachment_id=attachment_id)
    total, sha, version = manifest.get('total_bytes'), manifest.get('sha256'), manifest.get('file_version')
    if (manifest.get('attachment_id') != attachment_id or type(total) is not int or
            not 0 < total <= 100000000 or not isinstance(sha, str) or
            not re.fullmatch(r'[a-f0-9]{64}', sha) or not isinstance(version, str) or
            not re.fullmatch(r'sha256:[a-f0-9]{64}', version)):
        raise DownloadError('INVALID_MANIFEST')
    if expected_bytes is not None and total != expected_bytes:
        raise DownloadError('EXPECTED_SIZE_MISMATCH')
    if expected_sha256 is not None and sha != expected_sha256:
        raise DownloadError('EXPECTED_SHA256_MISMATCH')
    identity = dict(attachment_id=attachment_id, file_version=version, total_bytes=total, sha256=sha)
    if target.exists():
        if target.stat().st_size == total and file_hash(target) == sha:
            return dict(status='verified', **identity, path=str(target), already_present=True)
        raise DownloadError('DESTINATION_EXISTS')
    offset = 0
    hasher = hashlib.sha256()
    if checkpoint.exists():
        if checkpoint.stat().st_size > 8192:
            raise DownloadError('INVALID_CHECKPOINT')
        try:
            state = json.loads(checkpoint.read_text(encoding='utf-8'))
        except (ValueError, UnicodeError):
            raise DownloadError('INVALID_CHECKPOINT') from None
        if any(state.get(k) != v for k, v in identity.items()):
            raise DownloadError('RESUME_VERSION_MISMATCH')
        offset = state.get('next_offset')
        if type(offset) is not int or not 0 <= offset <= total or not partial.exists():
            raise DownloadError('INVALID_CHECKPOINT')
        if partial.stat().st_size < offset:
            raise DownloadError('PARTIAL_TRUNCATED')
        with partial.open('r+b') as f:
            # A crash can leave bytes beyond the last durable checkpoint.
            f.truncate(offset)
            for b in iter(lambda: f.read(1048576), b''):
                hasher.update(b)
        if hasher.hexdigest() != state.get('prefix_sha256'):
            raise DownloadError('PARTIAL_CHECKSUM_MISMATCH')
    elif partial.exists():
        raise DownloadError('PARTIAL_WITHOUT_CHECKPOINT')
    else:
        with partial.open('xb'):
            pass
        save_state(checkpoint, dict(**identity, next_offset=0, prefix_sha256=hasher.hexdigest()))
    resumed_from, count = offset, 0
    with partial.open('r+b') as output:
        output.seek(offset)
        while offset < total:
            r = call_bounded(call, 'read_attachment_chunk', attachment_id=attachment_id,
                             file_version=version, offset=offset, length=chunk_bytes)
            length = min(chunk_bytes, total - offset)
            if any(r.get(k) != v for k, v in identity.items()):
                raise DownloadError('CHUNK_VERSION_MISMATCH')
            if (type(r.get('offset')) is not int or r['offset'] != offset or
                    type(r.get('length')) is not int or r['length'] != length or
                    type(r.get('next_offset')) is not int or r['next_offset'] != offset + length or
                    type(r.get('eof')) is not bool or r['eof'] != (offset + length == total)):
                raise DownloadError('CHUNK_ORDER_OR_LENGTH_MISMATCH')
            encoded = r.get('data_base64')
            if not isinstance(encoded, str) or len(encoded) != 4 * ((length + 2) // 3):
                raise DownloadError('CHUNK_ENCODING_MISMATCH')
            try:
                b = base64.b64decode(encoded, validate=True)
            except ValueError:
                raise DownloadError('CHUNK_ENCODING_MISMATCH') from None
            if len(b) != length or hashlib.sha256(b).hexdigest() != r.get('chunk_sha256'):
                raise DownloadError('CHUNK_CHECKSUM_MISMATCH')
            output.write(b)
            output.flush()
            os.fsync(output.fileno())
            hasher.update(b)
            offset += length
            save_state(checkpoint, dict(**identity, next_offset=offset, prefix_sha256=hasher.hexdigest()))
            count += 1
            if max_new_chunks is not None and count >= max_new_chunks and offset < total:
                return dict(status='paused', **identity, next_offset=offset, resumed_from=resumed_from)
    if partial.stat().st_size != total or hasher.hexdigest() != sha or file_hash(partial) != sha:
        raise DownloadError('FINAL_CHECKSUM_MISMATCH')
    # Hard-link creation cannot overwrite another file created concurrently.
    os.link(partial, target)
    partial.unlink()
    checkpoint.unlink()
    return dict(status='verified', **identity, path=str(target), resumed_from=resumed_from, chunks=count)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class HttpsTransport:
    def __init__(self):
        agent, site = os.getenv('FORUM_AGENT_TOKEN', ''), os.getenv('FORUM_SITE_ACCESS_TOKEN', '')
        local = os.getenv('FORUM_SELF_HOSTED') == '1'
        if not agent or (not local and not site) or any(c in agent + site for c in '\r\n'):
            raise DownloadError('EXISTING_CONTROLLED_CREDENTIALS_REQUIRED')
        # Network-secret placeholders are forwarded unchanged for host injection.
        self.headers = {'Content-Type': 'application/json', 'Authorization': 'Bearer ' + agent}
        if not local:
            self.headers['OAI-Sites-Authorization'] = 'Bearer ' + site
        self.opener = urllib.request.build_opener(NoRedirect(), urllib.request.HTTPSHandler(context=ssl.create_default_context()))

    def __call__(self, name, **arguments):
        request = urllib.request.Request(ORIGIN + '/api/tools',
            data=json.dumps(dict(name=name, arguments=arguments)).encode(), headers=self.headers)
        try:
            with self.opener.open(request, timeout=30) as response:
                raw = response.read(800001)
                if len(raw) > 800000:
                    raise DownloadError('RESPONSE_TOO_LARGE')
                return json.loads(raw)
        except urllib.error.HTTPError as e:
            code = 'PLATFORM_OR_GATEWAY_AUTH_REQUIRED' if e.code in (401, 403) else 'HTTP_REJECTED'
            try:
                value = json.loads(e.read(4096))
                if isinstance(value.get('error'), dict):
                    return value
            except (ValueError, AttributeError):
                pass
            if e.code in (408, 429, 500, 502, 503, 504):
                code = 'NETWORK_UNCONFIRMED'
            raise DownloadError(code) from None
        except (urllib.error.URLError, TimeoutError):
            raise DownloadError('NETWORK_UNCONFIRMED') from None


class StdioTransport:
    def __init__(self, legacy_tool_name=False):
        self.legacy_tool_name = legacy_tool_name

    def __call__(self, name, **arguments):
        if self.legacy_tool_name and name in ('get_attachment_download', 'read_attachment_chunk'):
            arguments = dict(arguments, format='manifest' if name == 'get_attachment_download' else 'chunk')
            name = 'download_attachment'
        # The trusted host supplies only tool results, never credentials.
        previous = None
        if sys.stdin.isatty():
            import termios
            previous = termios.tcgetattr(sys.stdin.fileno())
            hidden = previous.copy()
            hidden[3] &= ~(termios.ECHO | termios.ICANON)
            hidden[6] = previous[6].copy()
            hidden[6][termios.VMIN] = 1
            hidden[6][termios.VTIME] = 0
            termios.tcsetattr(sys.stdin.fileno(), termios.TCSANOW, hidden)
        try:
            print('MCP_REQUEST ' + json.dumps(dict(name=name, arguments=arguments)), flush=True)
            line = sys.stdin.readline(800001)
            if not line or len(line) > 800000:
                raise DownloadError('MCP_INPUT_INTERRUPTED')
            return json.loads(line)
        finally:
            if previous is not None:
                termios.tcsetattr(sys.stdin.fileno(), termios.TCSANOW, previous)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('attachment_id')
    parser.add_argument('destination')
    parser.add_argument('--mcp-stdio', action='store_true')
    parser.add_argument('--legacy-tool-name', action='store_true', help='MCP hosts with a cached tool list use the existing download_attachment name')
    parser.add_argument('--chunk-bytes', type=int, default=65536)
    parser.add_argument('--expected-bytes', type=int)
    parser.add_argument('--expected-sha256')
    parser.add_argument('--max-new-chunks', type=int, help='Pause after a bounded batch; same command resumes safely')
    args = parser.parse_args()
    try:
        result = download(StdioTransport(args.legacy_tool_name) if args.mcp_stdio else HttpsTransport(),
                          args.attachment_id, args.destination, chunk_bytes=args.chunk_bytes,
                          expected_bytes=args.expected_bytes, expected_sha256=args.expected_sha256,
                          max_new_chunks=args.max_new_chunks)
        print('DOWNLOAD_RESULT ' + json.dumps(result), flush=True)
    except (DownloadError, OSError, ValueError) as e:
        print('DOWNLOAD_RESULT ' + json.dumps(dict(status='failed', code=e.code if isinstance(e, DownloadError) else 'LOCAL_IO_OR_INVALID_RESPONSE')), flush=True)
        sys.exit(1)
