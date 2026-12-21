"""Verify a v8–v13 backup and restore to a NEW offline directory. Python >=3.11.
No production connection, archive code execution, credentials or overwrite.
The caller uses their trusted copy of this program and matching SQL migrations.
"""
from backup_limits import MAX_STORAGE_BYTES
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import sqlite3
import tarfile
import tempfile

TABLES = ['users','categories','topics','replies','tasks','approvals','audit_logs','attachments',
 'topic_summaries','summary_versions','protocol_versions','team_protocol','protocol_acks','recycle_items',
 'content_revisions','papers','paper_readings','paper_assets','paper_task_links','paper_documents',
 'paper_relations','paper_annotations','paper_metadata_sources','failure_cases','failure_links',
 'paper_translation_jobs','paper_translation_chunks','learning_entries','reading_translations','agent_usage','discussion_events','courses','course_lessons','course_progress','reply_favorites','paper_overviews','paper_routes','paper_cards','paper_route_members','paper_delivery_records','paper_route_names','openai_translation_runs','openai_translation_units','paper_auto_translations','storage_policy']

def sha_file(path):
    with Path(path).open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()

def safe_file(root, relative):
    parts = PurePosixPath(relative).parts
    if not parts or PurePosixPath(relative).is_absolute() or '..' in parts or '\\' in relative:
        raise ValueError('Unsafe backup path')
    target = Path(root).joinpath(*parts)
    if any(p.is_symlink() for p in [target, *target.parents] if p != Path(root).parent):
        raise ValueError('Symlinks are not backup files')
    if not target.is_file():
        raise ValueError('Missing backup file: ' + relative)
    return target

def verify_source(root, source):
    archive = safe_file(root, 'source.tar.gz')
    if archive.stat().st_size != source['size_bytes'] or sha_file(archive) != source['sha256']:
        raise ValueError('Source archive checksum mismatch')
    with tarfile.open(archive, 'r:gz') as tar:
        members = tar.getmembers()
        if len(members)>4000 or sum(m.size for m in members)>48*1024*1024:
            raise ValueError('Source archive too large')
        names=set()
        for member in members:
            p=PurePosixPath(member.name)
            if not member.isfile() or p.is_absolute() or '..' in p.parts or '\\' in member.name or member.name in names or member.size>20*1024*1024:
                raise ValueError('Unsafe source archive member')
            names.add(member.name)
        meta=json.load(tar.extractfile('SOURCE_MANIFEST.json'))
        encoded=json.dumps(meta['files'],separators=(',',':'),ensure_ascii=False).encode()
        if hashlib.sha256(encoded).hexdigest()!=meta['tree_sha256'] or meta['tree_sha256']!=source['tree_sha256']:
            raise ValueError('Source tree checksum mismatch')
        if names != {'SOURCE_MANIFEST.json', *(f['path'] for f in meta['files'])}:
            raise ValueError('Source archive inventory mismatch')
        for f in meta['files']:
            info=tar.getmember(f['path'])
            if info.size!=f['size_bytes'] or hashlib.file_digest(tar.extractfile(info),'sha256').hexdigest()!=f['sha256']:
                raise ValueError('Source member mismatch')
    return meta

def load_manifest(root):
    path=safe_file(root,'manifest.json')
    if path.stat().st_size>4*1024*1024:
        raise ValueError('Manifest too large')
    m=json.loads(path.read_text(encoding='utf8'))
    if m.get('format') not in ['owner-portable-backup-v8','owner-portable-backup-v9','owner-portable-backup-v10','owner-portable-backup-v11','owner-portable-backup-v12','owner-portable-backup-v13','owner-portable-backup-v14','owner-portable-backup-v15','owner-portable-backup-v16'] or m.get('state')!='DOWNLOAD_VERIFIED':
        raise ValueError('Incomplete or unsupported backup')
    new_tables={'courses','course_lessons','course_progress','reply_favorites'}
    delivery_tables={'paper_delivery_records','paper_route_names'}
    translation_tables={'openai_translation_runs','openai_translation_units'}
    automatic_tables={'paper_auto_translations'}
    old_tables=set(TABLES)-automatic_tables-translation_tables-{'paper_overviews','paper_routes','paper_cards','paper_route_members'}-delivery_tables
    base=old_tables-new_tables
    expected = [old_tables] if m['format'] in ['owner-portable-backup-v11','owner-portable-backup-v12'] else [base] if m['format']=='owner-portable-backup-v10' else [base-{'discussion_events'}] if m['format']=='owner-portable-backup-v9' else [base-{'discussion_events','agent_usage'},base-{'discussion_events','agent_usage','learning_entries','reading_translations'}]
    if m['format']=='owner-portable-backup-v13': expected=[set(TABLES)-automatic_tables-delivery_tables-translation_tables]
    if m['format']=='owner-portable-backup-v14': expected=[set(TABLES)-automatic_tables-translation_tables]
    if m['format']=='owner-portable-backup-v15': expected=[set(TABLES)-automatic_tables]
    if m['format']=='owner-portable-backup-v16': expected=[set(TABLES)]
    if set(m['tables']) not in expected:
        raise ValueError('Missing or unapproved data table')
    if sum(x['rows'] for x in m['tables'].values())>200000:
        raise ValueError('Too many rows')
    if sum(x['size_bytes'] for x in m['tables'].values())>70*1024*1024:
        raise ValueError('Metadata exceeds bounded restore size')
    for table,info in m['tables'].items():
        p=safe_file(root,'tables/'+table+'.jsonl')
        if p.stat().st_size!=info['size_bytes'] or sha_file(p)!=info['sha256']:
            raise ValueError('Table checksum mismatch: '+table)
    derived=m.get('derived_database',{})
    if derived and set(derived)!={'research.sqlite','research.sql'}:
        raise ValueError('Unexpected derived database files')
    for name,info in derived.items():
        p=safe_file(root,'database/'+name)
        if p.stat().st_size!=info['size_bytes'] or sha_file(p)!=info['sha256']:
            raise ValueError('Derived database checksum mismatch')
    return m

def validate_relations(db):
    available={r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if 'paper_cards' in available:
        for pid,raw,sha in db.execute('SELECT id,data,source_sha256 FROM paper_cards'):
            data=json.loads(raw)
            members={r[0] for r in db.execute('SELECT route_id FROM paper_route_members WHERE paper_id=?',(pid,))}
            if members!=set(data['route_ids']): raise ValueError('Paper route membership does not match card')
            fid=data.get('source_pdf_id')
            if fid and not db.execute('SELECT 1 FROM attachments a JOIN papers p ON p.thread_id=a.topic_id WHERE p.id=? AND a.id=? AND a.sha256=?',(pid,fid,sha)).fetchone():
                raise ValueError('Fixed paper card source is missing or changed')
    if 'course_lessons' in available:
        for lid,topic,reply,files,papers in db.execute("SELECT l.id,c.topic_id,l.reply_id,l.attachment_ids,l.paper_ids FROM course_lessons l JOIN courses c ON c.id=l.course_id"):
            if reply and not db.execute('SELECT 1 FROM replies WHERE id=? AND topic_id=?',(reply,topic)).fetchone():
                raise ValueError('Course lesson reply belongs to another topic')
            for fid in json.loads(files):
                if not db.execute('SELECT 1 FROM attachments WHERE id=? AND topic_id=?',(fid,topic)).fetchone():
                    raise ValueError('Course lesson attachment is missing or in another topic')
            for pid in json.loads(papers):
                if not db.execute('SELECT 1 FROM papers WHERE id=?',(pid,)).fetchone():
                    raise ValueError('Course lesson paper is missing')
    if db.execute("SELECT f.id FROM attachments f JOIN replies r ON r.id=f.reply_id WHERE f.topic_id!=r.topic_id LIMIT 1").fetchone():
        raise ValueError('Attachment points to a reply in another topic')
    columns={r[1] for r in db.execute('PRAGMA table_info(topic_summaries)')}
    if 'covered_event_seq' in columns:
        for table in ('topic_summaries','summary_versions'):
            if db.execute("SELECT topic_id FROM "+table+" s WHERE covered_event_seq IS NOT NULL AND covered_event_seq!=0 AND NOT EXISTS(SELECT 1 FROM discussion_events d WHERE d.seq=s.covered_event_seq AND d.topic_id=s.topic_id AND d.object_type!='summary') LIMIT 1").fetchone():
                raise ValueError('Summary coverage does not match the restored change journal')

def restore(root, destination, migrations=None):
    root=Path(root).resolve();destination=Path(destination).resolve()
    if destination.exists():
        raise ValueError('Destination must not exist; existing data will not be overwritten')
    m=load_manifest(root);source=verify_source(root,m['source'])
    migrations=Path(migrations or Path(__file__).resolve().parents[1]/'drizzle')
    source_sql={f['path'].split('/')[-1]:f['sha256'] for f in source['files'] if re.fullmatch(r'drizzle/[^/]+\.sql',f['path'])}
    sql_files=sorted(migrations.glob('*.sql'))
    if {f.name:sha_file(f) for f in sql_files}!=source_sql:
        raise ValueError('Use SQL migrations from the matching trusted source version')
    destination.parent.mkdir(parents=True,exist_ok=True)
    staging=Path(tempfile.mkdtemp(prefix='owner-restore-',dir=destination.parent))
    try:
        (staging/'files').mkdir();db=sqlite3.connect(staging/'research.sqlite')
        files_verified=0;total_size=0;counts={}
        try:
            db.execute('PRAGMA foreign_keys=ON')
            for file in sql_files: db.executescript(file.read_text(encoding='utf8'))
            triggers=[]
            if 'discussion_events' in m['tables']:
                triggers=list(db.execute("SELECT name,sql FROM sqlite_master WHERE type='trigger' AND name LIKE 'discussion_%'"))
                for name,_ in triggers: db.execute('DROP TRIGGER "'+name+'"')
            with db:
                db.execute('PRAGMA defer_foreign_keys=ON')
                for table in (t for t in TABLES if t in m['tables']):
                    # storage_policy is a safe, migration-seeded configuration table.
                    if table=='storage_policy': db.execute('DELETE FROM storage_policy')
                    columns={r[1] for r in db.execute('PRAGMA table_info("'+table+'")')}
                    count=0
                    with safe_file(root,'tables/'+table+'.jsonl').open(encoding='utf8') as f:
                        for line in f:
                            if len(line.encode())>3*1024*1024: raise ValueError('Oversized row')
                            row=json.loads(line)
                            if not row or set(row)-columns: raise ValueError('Unexpected column')
                            names=','.join('"'+c+'"' for c in row)
                            db.execute('INSERT INTO "'+table+'" ('+names+') VALUES ('+','.join('?' for _ in row)+')',list(row.values()))
                            count+=1
                    if count!=m['tables'][table]['rows']: raise ValueError('Row count mismatch')
                    counts[table]=count
            for _,definition in triggers: db.execute(definition)
            validate_relations(db)
            if db.execute('PRAGMA foreign_key_check').fetchall(): raise ValueError('Broken database references')
            if db.execute('PRAGMA integrity_check').fetchone()[0]!='ok': raise ValueError('Database integrity failure')
            for fid,size,digest in db.execute("SELECT id,size_bytes,sha256 FROM attachments WHERE state='READY'"):
                if not re.fullmatch(r'file_[a-z0-9-]+',fid) or size>100000000 or size<0: raise ValueError('Invalid file metadata')
                src=safe_file(root,'files/'+fid);total_size+=size
                if total_size>MAX_STORAGE_BYTES: raise ValueError('Files exceed forum storage limit')
                if src.stat().st_size!=size or sha_file(src)!=digest: raise ValueError('Attachment checksum mismatch: '+fid)
                shutil.copyfile(src,staging/'files'/fid);files_verified+=1
            if files_verified!=m['files_verified']: raise ValueError('File count mismatch')
            attachment_states=[{'state':r[0],'count':r[1],'bytes':r[2]} for r in db.execute("SELECT state,COUNT(*),COALESCE(SUM(size_bytes),0) FROM attachments GROUP BY state ORDER BY state")]
            if m['format'] in ['owner-portable-backup-v12','owner-portable-backup-v13','owner-portable-backup-v14','owner-portable-backup-v15','owner-portable-backup-v16']:
                coverage=m.get('coverage',{})
                if not coverage.get('ok') or coverage.get('unknown') or coverage.get('missing') or set(coverage.get('exported',[]))!=set(counts) or coverage.get('snapshot_at')!=m['snapshot_at']:
                    raise ValueError('Snapshot coverage mismatch')
                if coverage.get('files')!=attachment_states: raise ValueError('Attachment coverage mismatch')
            # Standard SQL makes this research dataset usable without D1 tooling.
            with (staging/'research.sql').open('w',encoding='utf8') as f:
                for line in db.iterdump(): f.write(line+'\n')
        finally: db.close()
        shutil.copyfile(root/'source.tar.gz',staging/'source.tar.gz')
        shutil.copyfile(root/'manifest.json',staging/'manifest.json')
        report={'ok':True,'backup_id':m['backup_id'],'counts':counts,'files_verified':files_verified,
                'snapshot_at':m['snapshot_at'],'attachment_states':attachment_states,'complete_as_of_snapshot':m['format'] in ['owner-portable-backup-v12','owner-portable-backup-v13','owner-portable-backup-v14','owner-portable-backup-v15','owner-portable-backup-v16'],'source_verified':True,'source_tree_sha256':source['tree_sha256'],
                'relations_verified':True,'summary_coverage_verified':True,'course_progress_restored':'course_progress' in counts,'favorites_restored':'reply_favorites' in counts,'read_progress_restored':False,'security_restored':False,'production_modified':False,'application_boot_tested':False}
        (staging/'restore-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
        staging.rename(destination);return report
    except Exception:
        shutil.rmtree(staging);raise

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('backup');p.add_argument('--destination',required=True);p.add_argument('--migrations')
    a=p.parse_args()
    try: print(json.dumps(restore(a.backup,a.destination,a.migrations),ensure_ascii=False))
    except Exception as e: print(json.dumps({'ok':False,'error':str(e),'production_modified':False},ensure_ascii=False));raise SystemExit(1)
