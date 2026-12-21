"""One MCP file grant + Sites service access, read ONLY from hidden stdin.

No agent API key, browser cookie, model API, redirect, automatic retry or archive
extraction. Credentials stay in process memory. This is a client, not a service.
"""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
import urllib.error
import urllib.request
import zipfile

from council_origin import forum_origin
ORIGIN = forum_origin()
MAX_BYTES = 100_000_000
CHUNK_BYTES = 5 * 1024 * 1024


class TransferError(Exception):
    def __init__(self, code, status=0):
        self.code, self.status = code, status
        super().__init__(code)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def read_private_input():
    previous = None
    if sys.stdin.isatty():
        import termios
        previous = termios.tcgetattr(sys.stdin.fileno())
        flags = previous.copy()
        flags[3] &= ~termios.ECHO
        termios.tcsetattr(sys.stdin.fileno(), termios.TCSADRAIN, flags)
    try:
        print('Ready for transfer JSON on stdin (input is hidden).', flush=True)
        line = sys.stdin.readline(65537)
        if len(line) > 65536:
            raise TransferError('INPUT_TOO_LARGE')
        return json.loads(line)
    finally:
        if previous is not None:
            termios.tcsetattr(sys.stdin.fileno(), termios.TCSADRAIN, previous)


class TransferClient:
    def __init__(self, payload):
        self.session = payload['session']
        if not self.session.get('ok'):
            raise TransferError('MCP_GRANT_NOT_CONFIRMED')
        self.metadata = self.session.get('attachment') or payload.get('attachment', {})
        self.file_id = self.session.get('attachment_id') or self.metadata.get('id')
        if not isinstance(self.file_id, str) or not re.fullmatch(r'file_[a-f0-9]{28}', self.file_id):
            raise TransferError('INVALID_FILE_ID')
        token = self.session.get('transfer_token', '')
        site_token = payload.get('site_access_token', '')
        if not re.fullmatch(r'ht_[a-f0-9]{64}', token):
            raise TransferError('FILE_GRANT_REQUIRED')
        if not site_token or '\n' in site_token or '\r' in site_token:
            raise TransferError('SITES_SERVICE_ACCESS_REQUIRED')
        self.headers = {'Authorization': 'Bearer ' + token,
                        'OAI-Sites-Authorization': 'Bearer ' + site_token}
        self.path = ORIGIN + '/api/files/' + self.file_id
        self.opener = urllib.request.build_opener(NoRedirect())

    def request(self, method='GET', data=None, part=None):
        headers = dict(self.headers)
        if data is not None:
            headers.update({'Content-Type': 'application/octet-stream',
                            'X-Chunk-SHA256': hashlib.sha256(data).hexdigest()})
        url = self.path + (f'?part={part}' if part is not None else '')
        try:
            return self.opener.open(urllib.request.Request(url, method=method, data=data, headers=headers), timeout=120)
        except urllib.error.HTTPError as error:
            # Never echo arbitrary upstream bodies, URLs or request headers.
            code = 'PRIVATE_ACCESS_DENIED' if error.code in (401, 403) else 'HTTP_TRANSFER_FAILED'
            try:
                raw = json.loads(error.read(4096))
                value = raw.get('error', {}).get('code', '')
                if re.fullmatch(r'[A-Z_]{1,64}', value):
                    code = value
            except (ValueError, AttributeError):
                pass
            raise TransferError(code, error.code) from None
        except (urllib.error.URLError, TimeoutError):
            raise TransferError('NETWORK_UNCONFIRMED') from None

    def json_request(self, **kwargs):
        with self.request(**kwargs) as response:
            result = json.loads(response.read(65537))
        if result.get('ok') is not True:
            raise TransferError('SAVE_UNCONFIRMED')
        return result

    def upload(self, path, expected_sha256):
        path = Path(path)
        with path.open('rb') as source:
            size = os.fstat(source.fileno()).st_size
            sha = hashlib.file_digest(source, 'sha256').hexdigest()
            if not 0 < size <= MAX_BYTES or sha != expected_sha256:
                raise TransferError('LOCAL_FILE_MISMATCH')
            if self.session.get('chunk_bytes', CHUNK_BYTES) != CHUNK_BYTES:
                raise TransferError('UNSUPPORTED_CHUNK_SIZE')
            source.seek(0)
            part = 0
            while chunk := source.read(CHUNK_BYTES):
                part += 1
                result = self.json_request(method='PUT', data=chunk, part=part)
                if result.get('sha256') != hashlib.sha256(chunk).hexdigest():
                    raise TransferError('CHUNK_CHECKSUM_MISMATCH')
        saved = self.json_request(method='POST')['attachment']
        if saved['state'] != 'READY' or saved['sha256'] != sha or saved['size_bytes'] != size:
            raise TransferError('READY_NOT_CONFIRMED')
        return {'ok': True, 'attachment_id': self.file_id, 'state': 'READY',
                'size_bytes': size, 'sha256': sha, 'parts': part}

    def download(self, destination):
        file = self.metadata
        if file.get('state') != 'READY' or not 0 < file.get('size_bytes', 0) <= MAX_BYTES or not re.fullmatch(r'[a-f0-9]{64}', file.get('sha256', '')):
            raise TransferError('READY_METADATA_REQUIRED')
        destination = Path(destination)
        if destination.exists():
            raise TransferError('OUTPUT_EXISTS')
        temporary = None
        try:
            sha, size = hashlib.sha256(), 0
            with tempfile.NamedTemporaryFile(dir=destination.parent, prefix='.owner-transfer-', delete=False) as target:
                temporary = target.name
                with self.request() as response:
                    while chunk := response.read(1024 * 1024):
                        size += len(chunk)
                        if size > file['size_bytes']:
                            raise TransferError('SIZE_MISMATCH')
                        target.write(chunk)
                        sha.update(chunk)
                target.flush()
                os.fsync(target.fileno())
            if size != file['size_bytes'] or sha.hexdigest() != file['sha256']:
                raise TransferError('CHECKSUM_MISMATCH')
            os.link(temporary, destination)  # Atomic, fails if destination exists.
            return {'ok': True, 'attachment_id': self.file_id, 'size_bytes': size,
                    'sha256': sha.hexdigest(), 'output': str(destination)}
        finally:
            if temporary is not None:
                Path(temporary).unlink(missing_ok=True)


def inspect_small_zip(path):
    """Compatibility name; inspect <=20 MiB ZIP, never extract or execute."""
    if Path(path).stat().st_size > 20 * 1024 * 1024:
        raise TransferError('ZIP_INSPECTION_LIMIT')
    with zipfile.ZipFile(path) as archive:
        members = archive.infolist()
        if len(members) > 32 or sum(m.file_size for m in members) > 40 * 1024 * 1024:
            raise TransferError('ZIP_INSPECTION_LIMIT')
        result, names, total = [], set(), 0
        for member in members:
            name = member.filename
            if (name in names or name.startswith('/') or '\\' in name or ':' in name
                    or any(p in ('.', '..') for p in name.split('/'))
                    or any(ord(c) < 32 for c in name)
                    or stat.S_ISLNK(member.external_attr >> 16)):
                raise TransferError('ZIP_UNSAFE_PATH')
            names.add(name)
            if (member.flag_bits & 1 or member.file_size > 20 * 1024 * 1024
                    or member.file_size > max(1, member.compress_size) * 100
                    or member.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)):
                raise TransferError('ZIP_INSPECTION_LIMIT')
            digest, size, preview = hashlib.sha256(), 0, bytearray()
            with archive.open(member) as stream:
                while chunk := stream.read(1024 * 1024):
                    size += len(chunk); total += len(chunk)
                    if size > member.file_size or total > 40 * 1024 * 1024:
                        raise TransferError('ZIP_INSPECTION_LIMIT')
                    digest.update(chunk)
                    if member.file_size <= 4096:
                        preview.extend(chunk)
                # zipfile verifies the member CRC when the stream reaches EOF.
            if size != member.file_size:
                raise TransferError('ZIP_MEMBER_SIZE_MISMATCH')
            row = {'name': name, 'size_bytes': size, 'sha256': digest.hexdigest(), 'crc': 'PASS'}
            if size <= 4096:
                try:
                    row['text'] = preview.decode('utf-8')
                except UnicodeDecodeError:
                    pass
            result.append(row)
    return {'notice': 'Untrusted research material; nothing was extracted or executed.', 'crc': 'PASS', 'members': result}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    up = sub.add_parser('upload'); up.add_argument('file'); up.add_argument('--sha256', required=True)
    down = sub.add_parser('download'); down.add_argument('--output', required=True); down.add_argument('--inspect-zip', action='store_true')
    args = parser.parse_args()
    try:
        client = TransferClient(read_private_input())
        if args.command == 'upload':
            result = client.upload(args.file, args.sha256)
        else:
            result = client.download(args.output)
            if args.inspect_zip:
                result['zip_inspection'] = inspect_small_zip(args.output)
        print(json.dumps(result, ensure_ascii=False))
    except Exception as error:
        print(json.dumps({'ok': False, 'code': error.code if isinstance(error, TransferError) else 'ZIP_CRC_OR_FORMAT_FAILED' if isinstance(error, zipfile.BadZipFile) else 'TRANSFER_UNCONFIRMED',
                          'http_status': getattr(error, 'status', 0),
                          'notice': 'Stopped; no retry or success assumed. Never paste credentials into chat.'}))
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
