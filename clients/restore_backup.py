"""Verify a research backup and restore into a NEW local folder only.
No network, production DB access, account credentials, archive extraction or execution.
"""
from backup_limits import MAX_STORAGE_BYTES
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import sqlite3
import tempfile
import zipfile
from contextlib import contextmanager
from types import SimpleNamespace

TABLES = ['users', 'categories', 'topics', 'replies', 'tasks', 'approvals', 'audit_logs', 'attachments', 'topic_summaries', 'summary_versions']

V2_TABLES = TABLES + ['protocol_versions', 'team_protocol', 'protocol_acks', 'recycle_items']


class DirectoryArchive:
    """Read a browser-produced folder without following symlinks."""
    def __init__(self, root): self.root = Path(root).resolve()
    def path(self, name):
        if not re.fullmatch(r'research\.json|files/file_[a-z0-9-]+', name):
            raise ValueError('Unsafe backup path')
        p = self.root / name
        if any(x.is_symlink() for x in [p, p.parent]) or not p.is_file():
            raise ValueError('Missing file or symlink in backup')
        return p
    def getinfo(self, name):
        p = self.path(name)
        return SimpleNamespace(filename=name, file_size=p.stat().st_size, flag_bits=0)
    def open(self, info): return self.path(info.filename).open('rb')
    def read(self, info): return self.path(info.filename).read_bytes()
    def __enter__(self): return self
    def __exit__(self, *args): pass


def restore(archive_path, destination, migrations):
    destination = Path(destination).resolve()
    if destination.exists():
        raise ValueError('Destination must not exist; existing data will never be overwritten')
    destination.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix='owner-restore-', dir=destination.parent))
    try:
        with (DirectoryArchive(archive_path) if Path(archive_path).is_dir() else zipfile.ZipFile(archive_path)) as archive:
            info = archive.getinfo('research.json')
            if info.file_size > 20 * 1024 * 1024:
                raise ValueError('Manifest too large')
            document = json.loads(archive.read(info))
            if document.get('format') not in ['owner-research-backup-v1', 'owner-research-backup-v2', 'owner-research-backup-v3', 'owner-research-backup-v4', 'owner-research-backup-v5', 'owner-research-backup-v6', 'owner-research-backup-v7', 'owner-research-backup-v8', 'owner-research-backup-v9', 'owner-research-backup-v10','owner-research-backup-v11','owner-research-backup-v12','owner-research-backup-v13','owner-research-backup-v14','owner-research-backup-v15']:
                raise ValueError('Unknown backup format')
            raw = document['payload_json']
            if hashlib.sha256(raw.encode()).hexdigest() != document['payload_sha256']:
                raise ValueError('Payload checksum mismatch')
            tables = json.loads(raw)
            expected_tables = V2_TABLES + ['content_revisions', 'papers', 'paper_readings', 'paper_assets', 'paper_task_links', 'paper_documents', 'paper_relations', 'paper_annotations', 'paper_metadata_sources'] if document['format'] == 'owner-research-backup-v5' else V2_TABLES + ['content_revisions', 'papers', 'paper_readings', 'paper_assets', 'paper_task_links'] if document['format'] == 'owner-research-backup-v4' else V2_TABLES + ['content_revisions'] if document['format'] == 'owner-research-backup-v3' else V2_TABLES if document['format'] == 'owner-research-backup-v2' else TABLES
            if document['format'] in ['owner-research-backup-v6', 'owner-research-backup-v7', 'owner-research-backup-v8', 'owner-research-backup-v9', 'owner-research-backup-v10','owner-research-backup-v11','owner-research-backup-v12','owner-research-backup-v13','owner-research-backup-v14','owner-research-backup-v15']:
                expected_tables = V2_TABLES + ['content_revisions', 'papers', 'paper_readings', 'paper_assets', 'paper_task_links', 'paper_documents', 'paper_relations', 'paper_annotations', 'paper_metadata_sources', 'failure_cases', 'failure_links']
            if document['format'] in ['owner-research-backup-v7','owner-research-backup-v8', 'owner-research-backup-v9', 'owner-research-backup-v10','owner-research-backup-v11','owner-research-backup-v12','owner-research-backup-v13','owner-research-backup-v14','owner-research-backup-v15']:
                expected_tables += ['paper_translation_jobs', 'paper_translation_chunks']
            if document['format'] in ['owner-research-backup-v8', 'owner-research-backup-v9', 'owner-research-backup-v10','owner-research-backup-v11','owner-research-backup-v12','owner-research-backup-v13','owner-research-backup-v14','owner-research-backup-v15']:
                expected_tables += ['learning_entries','reading_translations']
            if document['format'] in ['owner-research-backup-v9','owner-research-backup-v10','owner-research-backup-v11','owner-research-backup-v12','owner-research-backup-v13','owner-research-backup-v14','owner-research-backup-v15']:
                expected_tables += ['agent_usage']
            if document['format'] in ['owner-research-backup-v10','owner-research-backup-v11','owner-research-backup-v12','owner-research-backup-v13','owner-research-backup-v14','owner-research-backup-v15']:
                expected_tables += ['discussion_events']
            if document['format'] in ['owner-research-backup-v11','owner-research-backup-v12','owner-research-backup-v13','owner-research-backup-v14','owner-research-backup-v15']:
                expected_tables += ['courses','course_lessons','course_progress','reply_favorites']
            if document['format'] in ['owner-research-backup-v12','owner-research-backup-v13','owner-research-backup-v14','owner-research-backup-v15']:
                expected_tables += ['paper_overviews','paper_routes','paper_cards','paper_route_members']
            if document['format'] in ['owner-research-backup-v13','owner-research-backup-v14','owner-research-backup-v15']:
                expected_tables += ['paper_delivery_records','paper_route_names']
            if document['format'] in ['owner-research-backup-v14','owner-research-backup-v15']:
                expected_tables += ['openai_translation_runs','openai_translation_units']
            if document['format']=='owner-research-backup-v15':
                expected_tables += ['paper_auto_translations']
            if set(tables) != set(expected_tables):
                raise ValueError('Unexpected/missing tables; credentials must not be restored')
            if sum(f['size_bytes'] for f in document['files']) > MAX_STORAGE_BYTES:
                raise ValueError('Backup exceeds the forum application storage limit')
            attachments = {r['id']: r for r in tables['attachments']}
            if len(attachments) != len(document['files']) or len({f['id'] for f in document['files']}) != len(document['files']):
                raise ValueError('Incomplete file manifest')
            (staging / 'files').mkdir()
            for file in document['files']:
                fid = file['id']
                if not re.fullmatch(r'file_[a-z0-9-]+', fid) or file['archive_path'] != 'files/' + fid:
                    raise ValueError('Unsafe attachment identifier')
                record = attachments.get(fid)
                if not record or record['sha256'] != file['sha256'] or record['size_bytes'] != file['size_bytes']:
                    raise ValueError('File and database manifest disagree')
                info = archive.getinfo(file['archive_path'])
                if info.file_size != file['size_bytes'] or info.file_size > 100000000 or info.flag_bits & 1:
                    raise ValueError('Unexpected attachment size or encryption')
                h = hashlib.sha256(); size = 0
                with archive.open(info) as source, (staging / 'files' / fid).open('xb') as target:
                    while chunk := source.read(1024 * 1024):
                        size += len(chunk)
                        if size > file['size_bytes']:
                            raise ValueError('Decompression exceeds declared size')
                        h.update(chunk); target.write(chunk)
                if size != file['size_bytes'] or h.hexdigest() != file['sha256']:
                    raise ValueError('Attachment checksum mismatch')
            db = sqlite3.connect(staging / 'research.sqlite')
            try:
                db.execute('PRAGMA foreign_keys=ON')
                for migration in sorted(Path(migrations).glob('*.sql')):
                    db.executescript(migration.read_text())
                triggers=[]
                if 'discussion_events' in expected_tables:
                    triggers=list(db.execute("SELECT name,sql FROM sqlite_master WHERE type='trigger' AND name LIKE 'discussion_%'"))
                    for name,_ in triggers: db.execute('DROP TRIGGER "'+name+'"')
                with db:
                    for name in expected_tables:
                        allowed = {r[1] for r in db.execute(f'PRAGMA table_info("{name}")')}
                        if len(tables[name]) > 20000:
                            raise ValueError('Too many rows')
                        for row in tables[name]:
                            if set(row) - allowed:
                                raise ValueError('Schema mismatch; use the matching source version')
                            columns = ','.join('"' + c + '"' for c in row)
                            db.execute(f'INSERT INTO "{name}" ({columns}) VALUES ({",".join("?" for _ in row)})', list(row.values()))
                for _,definition in triggers: db.execute(definition)
                from restore_portable import validate_relations
                validate_relations(db)
                if db.execute('PRAGMA foreign_key_check').fetchall():
                    raise ValueError('Broken references')
                if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                    raise ValueError('SQLite integrity failure')
                counts = {name: db.execute(f'SELECT COUNT(*) FROM "{name}"').fetchone()[0] for name in expected_tables}
            finally:
                db.close()
            (staging / 'restore-report.json').write_text(json.dumps({'ok': True, 'counts': counts, 'files_verified': len(attachments), 'security_restored': False, 'production_modified': False, 'backup_format': document['format']}, ensure_ascii=False, indent=2))
        staging.rename(destination)
        return {'ok': True, 'destination': str(destination), 'counts': counts, 'files_verified': len(attachments), 'production_modified': False, 'backup_format': document['format']}
    except Exception:
        shutil.rmtree(staging)
        raise


if __name__ == '__main__':
    p = argparse.ArgumentParser(description='Verify and restore into a NEW local copy; never touches production')
    p.add_argument('archive'); p.add_argument('--destination', required=True); p.add_argument('--migrations', default=str(Path(__file__).resolve().parents[1] / 'drizzle'))
    args = p.parse_args()
    print(json.dumps(restore(args.archive, args.destination, args.migrations), ensure_ascii=False, indent=2))
