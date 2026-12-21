"""Authenticated attachment transfer / full research backup. No model calls.

Uses FORUM_URL and FORUM_AGENT_TOKEN. Only Sites needs FORUM_SITE_ACCESS_TOKEN.
No automatic retries, no redirects, no credential output. Downloads never execute.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import urllib.request
import uuid
import zipfile
from forum_client import ForumClient, ForumError


def request(client, path, method='GET', data=None):
    if not path.startswith('/api/') or '..' in path or '\\' in path:
        raise ValueError('Unsafe API path')
    headers = dict(client._headers)
    if data is not None:
        headers['Content-Type'] = 'application/octet-stream'
    return client._opener.open(urllib.request.Request(client.endpoint.removesuffix('/api/tools') + path, data=data, headers=headers, method=method), timeout=120)


def upload(client, path, topic_id, reply_id=None, request_id=None):
    path = Path(path)
    with path.open('rb') as source:
        sha = hashlib.file_digest(source, 'sha256').hexdigest()
    params = dict(topic_id=topic_id, filename=path.name, size_bytes=path.stat().st_size, sha256=sha, request_id=request_id or str(uuid.uuid4()))
    if reply_id:
        params['reply_id'] = reply_id
    created = client.call('upload_attachment', **params)
    if created.get('attachment', {}).get('state') == 'READY':
        return created['attachment']
    with path.open('rb') as source:
        part = 1
        while chunk := source.read(created['chunk_bytes']):
            with request(client, created['upload_path'] + '?part=' + str(part), 'PUT', chunk) as response:
                result = json.load(response)
                if not result.get('ok'):
                    raise ForumError('CHUNK_UNCONFIRMED')
            part += 1
    saved = client.call('complete_upload', attachment_id=created['attachment_id'])['attachment']
    if saved['sha256'] != sha:
        raise ForumError('CHECKSUM_MISMATCH')
    return saved


def copy_verified(client, file, sink):
    digest = hashlib.sha256()
    size = 0
    with request(client, '/api/files/' + file['id']) as response:
        while chunk := response.read(1024 * 1024):
            size += len(chunk)
            if size > file['size_bytes']:
                raise ForumError('SIZE_MISMATCH')
            sink.write(chunk)
            digest.update(chunk)
    if size != file['size_bytes'] or digest.hexdigest() != file['sha256']:
        raise ForumError('CHECKSUM_MISMATCH')


def backup(client, destination):
    with request(client, '/api/export?format=backup') as response:
        document = response.read(20 * 1024 * 1024 + 1)
    if len(document) > 20 * 1024 * 1024:
        raise ForumError('BACKUP_TOO_LARGE')
    manifest = json.loads(document)
    if hashlib.sha256(manifest['payload_json'].encode()).hexdigest() != manifest['payload_sha256']:
        raise ForumError('BACKUP_CHECKSUM_MISMATCH')
    # Mode x never overwrites an existing private backup. ZIP STORE avoids expansion surprises.
    with zipfile.ZipFile(destination, 'x', compression=zipfile.ZIP_STORED, allowZip64=True) as archive:
        archive.writestr('research.json', document)
        for file in manifest['files']:
            if file['archive_path'] != 'files/' + file['id']:
                raise ValueError('Invalid archive path')
            with archive.open(file['archive_path'], 'w', force_zip64=True) as sink:
                copy_verified(client, file, sink)
    return {'ok': True, 'files': len(manifest['files']), 'backup': str(destination)}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Private forum file transfer; no execution or paid APIs')
    sub = parser.add_subparsers(dest='command', required=True)
    up = sub.add_parser('upload'); up.add_argument('file'); up.add_argument('--topic', required=True); up.add_argument('--reply'); up.add_argument('--request-id')
    down = sub.add_parser('download'); down.add_argument('attachment_id'); down.add_argument('--output', required=True)
    back = sub.add_parser('backup'); back.add_argument('--output', required=True)
    args = parser.parse_args(); client = ForumClient()
    try:
        if args.command == 'upload':
            result = upload(client, args.file, args.topic, args.reply, args.request_id)
        elif args.command == 'download':
            metadata = client.call('get_attachment_info', attachment_id=args.attachment_id)['attachment']
            with open(args.output, 'xb') as target:
                copy_verified(client, metadata, target)
            result = {'ok': True, 'attachment_id': metadata['id'], 'sha256': metadata['sha256']}
        else:
            result = backup(client, args.output)
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except Exception as error:
        # HTTPError text can include URLs; do not print response bodies or request headers.
        print(json.dumps({'ok': False, 'error': getattr(error, 'code', type(error).__name__), 'notice': '操作未完成；保留已有数据，不自动重试。不要将不完整的输出当作有效备份。'}, ensure_ascii=False))
        raise SystemExit(1)
