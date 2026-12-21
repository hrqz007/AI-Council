"""Private, bounded forum backup and GitHub round-trip verification. Python 3.11+.
Secrets: FORUM_BACKUP_TOKEN, FORUM_SITE_ACCESS_TOKEN; GH_TOKEN for publish only.
Never pass secrets on the command line. No model calls, redirects,
automatic retries, production restore, file execution, or replacement of old backups.
"""
from backup_limits import MAX_STORAGE_BYTES, MAX_ARCHIVE_BYTES, VOLUME_BYTES, MAX_VOLUMES
from backup_volumes import split_archive, join_archive
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
import tarfile
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zipfile
from restore_portable import TABLES, load_manifest, restore, sha_file, verify_source
from backup_transport import FORUM, BackupError, NoRedirect, credential, secure_opener

CLIENT_VERSION = 87

SERVER_ERRORS = frozenset('BACKUP_CREDENTIAL_REQUIRED BACKUP_CREDENTIAL_INVALID BACKUP_RATE_LIMIT BACKUP_NOT_FOUND BACKUP_EXPIRED SOURCE_VERSION_CHANGED BACKUP_BUSY BACKUP_SCHEMA_UNSUPPORTED BACKUP_SNAPSHOT_FAILED METHOD_NOT_ALLOWED BACKUP_FILE_NOT_FOUND FILE_NOT_READY BACKUP_TRANSFER_LIMIT STORAGE_UNAVAILABLE BACKUP_FILE_MISMATCH REPORT_INCOMPLETE REPORT_FILE_COUNT_MISMATCH BACKUP_ACTION_UNKNOWN BACKUP_SOURCE_UNAVAILABLE BACKUP_SOURCE_MISMATCH BACKUP_CLIENT_UPDATE_REQUIRED BACKUP_COVERAGE_INCOMPLETE'.split())

def write_json(path, value):
    p=Path(path);temp=p.with_suffix(p.suffix+'.part')
    temp.write_text(json.dumps(value,ensure_ascii=False,indent=2),encoding='utf8');temp.replace(p)

def bounded_json(response, maximum=8*1024*1024):
    data=response.read(maximum+1)
    if len(data)>maximum: raise BackupError('RESPONSE_TOO_LARGE')
    return json.loads(data)

class ForumBackup:
    def __init__(self):
        token=credential('FORUM_BACKUP_TOKEN')
        self.headers={'Authorization':'Bearer '+token,'Content-Type':'application/json'}
        if os.getenv('FORUM_SELF_HOSTED') != '1':
            self.headers['OAI-Sites-Authorization']='Bearer '+credential('FORUM_SITE_ACCESS_TOKEN')
        self.opener=secure_opener();self.last=0
    def request(self, action, *, params=None, data=None):
        if action not in {'status','source','create','manifest','records','file','report'}: raise BackupError('ACTION_NOT_ALLOWED')
        if params and 'action' in params: raise BackupError('ACTION_OVERRIDE_NOT_ALLOWED')
        time.sleep(max(0,0.4-(time.monotonic()-self.last)));self.last=time.monotonic()
        url=FORUM+'/api/backups?'+urllib.parse.urlencode({'action':action,**(params or {})})
        request=urllib.request.Request(url,headers=self.headers,data=None if data is None else json.dumps(data).encode(),method='GET' if data is None else 'POST')
        try: return self.opener.open(request,timeout=180)
        except urllib.error.HTTPError as e:
            if 300<=e.code<400: raise BackupError('REDIRECT_REJECTED') from None
            code='HTTP_'+str(e.code)
            try:
                reported=bounded_json(e,16384).get('error',{}).get('code','')
                if reported in SERVER_ERRORS: code=reported
            except Exception: pass
            raise BackupError(code) from None
        except (urllib.error.URLError,TimeoutError): raise BackupError('NETWORK_UNCONFIRMED') from None
    def call(self, action, **kwargs):
        with self.request(action,**kwargs) as response: result=bounded_json(response)
        if not result.get('ok'): raise BackupError('SERVER_DID_NOT_CONFIRM')
        return result
    def download(self, action, params, path, size, digest):
        path=Path(path)
        if path.exists():
            if path.stat().st_size==size and sha_file(path)==digest: return
            raise BackupError('EXISTING_FILE_MISMATCH')
        temp=path.with_suffix('.part');h=hashlib.sha256();count=0
        with self.request(action,params=params) as response,temp.open('wb') as f:
            while chunk:=response.read(1024*1024):
                count+=len(chunk)
                if count>size: raise BackupError('SIZE_MISMATCH')
                f.write(chunk);h.update(chunk)
        if count!=size or h.hexdigest()!=digest: raise BackupError('CHECKSUM_MISMATCH')
        temp.replace(path)

def read_workflow(client):
    """Read current instructions with existing API credentials; no browser or export."""
    status=client.call('status')
    workflow=status.get('workflow')
    if not isinstance(workflow,dict) or not workflow.get('steps'):
        raise BackupError('BACKUP_WORKFLOW_UNAVAILABLE')
    return {'ok':True,'workflow':workflow,'source':status['source'],
            'coverage':status.get('coverage'),'browser_login_required':False}

def require_current_status(status):
    workflow=status.get('workflow',{})
    if workflow.get('minimum_client_version',0)>CLIENT_VERSION:
        raise BackupError('BACKUP_CLIENT_UPDATE_REQUIRED')
    if not status.get('coverage',{}).get('ok'):
        raise BackupError('BACKUP_COVERAGE_INCOMPLETE')

def refresh_client(client,destination):
    """Download/verify current source into a new directory; never execute it."""
    destination=Path(destination).resolve()
    if destination.exists(): raise BackupError('DESTINATION_EXISTS')
    status=client.call('status');source=status['source']
    with tempfile.TemporaryDirectory(prefix='owner-source-') as temp:
        root=Path(temp)
        client.download('source',{'sha256':source['sha256']},root/'source.tar.gz',source['size_bytes'],source['sha256'])
        verify_source(root,source)
        destination.mkdir()
        with tarfile.open(root/'source.tar.gz','r:gz') as tar:
            for member in tar.getmembers():
                target=destination/member.name;target.parent.mkdir(parents=True,exist_ok=True)
                with tar.extractfile(member) as src,target.open('xb') as dst: shutil.copyfileobj(src,dst)
    return {'ok':True,'source':source,'output':str(destination),'next':'Run clients/backup.py from this new source directory. Existing credentials are unchanged; no code was executed.'}

def require_matching_client(meta):
    inventory={f['path']:f for f in meta['files']}
    for name in ['backup.py','backup_transport.py','backup_limits.py','backup_volumes.py','restore_portable.py']:
        expected=inventory.get('clients/'+name)
        local=Path(__file__).resolve().parent/name
        if not expected or not local.is_file() or sha_file(local)!=expected['sha256']:
            raise BackupError('BACKUP_CLIENT_UPDATE_REQUIRED')

def fetch_backup(client, destination, resume=False):
    root=Path(destination).resolve()
    if root.exists() and not resume: raise BackupError('OUTPUT_EXISTS_USE_NEW_DIRECTORY_OR_RESUME')
    if (root/'manifest.json').exists(): raise BackupError('COMPLETED_BACKUP_WILL_NOT_BE_OVERWRITTEN')
    root.mkdir(parents=True,exist_ok=True)
    for name in ['pages','tables','files']: (root/name).mkdir(exist_ok=True)
    run_path=root/'run.json'
    if run_path.exists(): run=json.loads(run_path.read_text())
    else:
        status=client.call('status');require_current_status(status);run={'request_id':str(uuid.uuid4()),'source':status['source']};write_json(run_path,run)
    source=run['source'];client.download('source',{'sha256':source['sha256']},root/'source.tar.gz',source['size_bytes'],source['sha256'])
    meta=verify_source(root,source);require_matching_client(meta)
    if 'snapshot' not in run:
        run['snapshot']=client.call('create',data={'request_id':run['request_id'],'expected_source_sha256':source['sha256'],'client_version':CLIENT_VERSION});write_json(run_path,run)
    remote=run['snapshot'];bid=remote['snapshot']['id']
    if remote['snapshot']['source_sha256']!=source['sha256']: raise BackupError('SOURCE_SNAPSHOT_MISMATCH')
    after=0;pages=[]
    for _ in range(20000):
        path=root/'pages'/f'{after}.json'
        if path.exists(): page=json.loads(path.read_text(encoding='utf8'))
        else:
            page=client.call('records',params={'id':bid,'after':after});write_json(path,page)
        if page['backup_id']!=bid or page['after']!=after or hashlib.sha256(page['payload_json'].encode()).hexdigest()!=page['payload_sha256']:
            raise BackupError('RECORD_PAGE_MISMATCH')
        pages.append(page)
        nxt=page['next_after']
        if nxt is None: break
        if not isinstance(nxt,int) or nxt<=after: raise BackupError('CURSOR_DID_NOT_ADVANCE')
        after=nxt
    else: raise BackupError('PAGE_LIMIT_REACHED')
    # Rebuild only this incomplete run's derived table files from verified immutable pages.
    handles={t:(root/'tables'/f'{t}.jsonl').open('w',encoding='utf8',newline='\n') for t in TABLES}
    counts={t:0 for t in TABLES};files=[];seen=set();last=0
    try:
        for page in pages:
            for record in json.loads(page['payload_json']):
                table=record['table_name'];key=(table,record['row_key'])
                if table not in counts or key in seen or record['id']<=last: raise BackupError('DUPLICATE_OR_INVALID_RECORD')
                last=record['id'];seen.add(key);counts[table]+=1
                row=json.loads(record['payload']);handles[table].write(record['payload']+'\n')
                if table=='attachments' and row['state']=='READY': files.append(row)
    finally:
        for f in handles.values(): f.close()
    expected={t['name']:t['rows'] for t in remote['tables']}
    if counts!=expected or sum(counts.values())!=remote['snapshot']['row_count']: raise BackupError('SNAPSHOT_COUNT_MISMATCH')
    if sum(f['size_bytes'] for f in files)>MAX_STORAGE_BYTES: raise BackupError('STORAGE_LIMIT_EXCEEDED')
    for f in files:
        if not re.fullmatch(r'file_[a-z0-9-]+',f['id']) or not re.fullmatch(r'[a-f0-9]{64}',f['sha256']) or not 0<=f['size_bytes']<=100000000:
            raise BackupError('INVALID_FILE_MANIFEST')
        client.download('file',{'id':bid,'file_id':f['id']},root/'files'/f['id'],f['size_bytes'],f['sha256'])
    tables={t:{'rows':counts[t],'size_bytes':(root/'tables'/f'{t}.jsonl').stat().st_size,'sha256':sha_file(root/'tables'/f'{t}.jsonl')} for t in TABLES}
    manifest={'format':remote['format'],'state':'DOWNLOAD_VERIFIED','backup_id':bid,'snapshot_at':remote['snapshot']['created_at'],'source':source,'tables':tables,'files_verified':len(files),'excluded':remote['excluded'],'coverage':remote['coverage'],'production_restore_permitted':False}
    write_json(root/'manifest.json',manifest)
    try:
        with tempfile.TemporaryDirectory(prefix='owner-verify-') as temp:
            dest=Path(temp)/'restored';report=restore(root,dest)
            (root/'database').mkdir(exist_ok=True)
            for name in ['research.sqlite','research.sql']: shutil.copyfile(dest/name,root/'database'/name)
        write_json(root/'restore-report.json',report)
        manifest['derived_database']={name:{'size_bytes':(root/'database'/name).stat().st_size,'sha256':sha_file(root/'database'/name)} for name in ['research.sqlite','research.sql']}
        write_json(root/'manifest.json',manifest)
    except Exception:
        (root/'manifest.json').rename(root/'manifest.unverified.json');raise
    return {'ok':True,'backup_id':bid,'files_verified':len(files),'local_restore_pass':True,'github_readback_pass':False,'source_tree_sha256':source['tree_sha256'],'snapshot_at':manifest['snapshot_at'],'complete_as_of_snapshot':True,'attachment_states':report['attachment_states'],'output':str(root)}

class Github:
    def __init__(self, repository):
        if not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+',repository): raise BackupError('INVALID_REPOSITORY')
        token=credential('GH_TOKEN',value=os.environ.get('GH_TOKEN') or os.environ.get('GITHUB_TOKEN',''))
        self.repo=repository;self.headers={'Authorization':'Bearer '+token,'Accept':'application/vnd.github+json','User-Agent':'OwnerBackup/66'};self.opener=secure_opener()
    def api(self,path,data=None,method=None):
        if not path.startswith('/repos/'+self.repo) or '..' in path: raise BackupError('GITHUB_PATH_NOT_ALLOWED')
        req=urllib.request.Request('https://api.github.com'+path,headers={**self.headers,'Content-Type':'application/json'},data=None if data is None else json.dumps(data).encode(),method=method or ('POST' if data is not None else 'GET'))
        try:
            with self.opener.open(req,timeout=120) as response: return bounded_json(response)
        except urllib.error.HTTPError as e: raise BackupError('GITHUB_REDIRECT_REJECTED' if 300<=e.code<400 else 'GITHUB_HTTP_'+str(e.code)) from None
    def require_private(self):
        repo=self.api('/repos/'+self.repo)
        if not repo.get('private') or repo.get('visibility','private')!='private': raise BackupError('PRIVATE_REPOSITORY_REQUIRED')
        return repo
    def upload(self,release_id,archive):
        url='/repos/'+self.repo+'/releases/'+str(release_id)+'/assets?name='+urllib.parse.quote(archive.name,safe='')
        with archive.open('rb') as f:
            req=urllib.request.Request('https://uploads.github.com'+url,headers={**self.headers,'Content-Type':('application/zip' if archive.suffix=='.zip' else 'application/json' if archive.suffix=='.json' else 'application/octet-stream'),'Content-Length':str(archive.stat().st_size)},data=f,method='POST')
            try:
                with self.opener.open(req,timeout=180) as response:
                    if response.status!=201: raise BackupError('GITHUB_UPLOAD_HTTP_'+str(response.status))
                    return bounded_json(response)
            except urllib.error.HTTPError as e: raise BackupError('GITHUB_UPLOAD_REDIRECT_REJECTED' if 300<=e.code<400 else 'GITHUB_UPLOAD_HTTP_'+str(e.code)) from None
    def download_asset(self,asset_id,destination,expected_size,expected_sha):
        req=urllib.request.Request('https://api.github.com/repos/'+self.repo+'/releases/assets/'+str(asset_id),headers={**self.headers,'Accept':'application/octet-stream'})
        try: response=self.opener.open(req,timeout=180)
        except urllib.error.HTTPError as e:
            raise BackupError('GITHUB_DOWNLOAD_REDIRECT_REJECTED' if 300<=e.code<400 else 'GITHUB_DOWNLOAD_HTTP_'+str(e.code)) from None
        h=hashlib.sha256();n=0
        with response,Path(destination).open('xb') as f:
            while chunk:=response.read(1024*1024):
                n+=len(chunk)
                if n>expected_size: raise BackupError('GITHUB_READBACK_SIZE_MISMATCH')
                h.update(chunk);f.write(chunk)
        if n!=expected_size or h.hexdigest()!=expected_sha: raise BackupError('GITHUB_READBACK_CHECKSUM_MISMATCH')

def unpack_backup(archive,destination):
    archive=Path(archive)
    if archive.name.endswith('.volumes.json'):
        with tempfile.TemporaryDirectory(prefix='owner-join-') as temp:
            merged=Path(temp)/'joined.zip';join_archive(archive,merged);unpack_backup(merged,destination)
        return
    if archive.is_symlink() or not archive.is_file() or archive.stat().st_size>MAX_ARCHIVE_BYTES: raise BackupError('ARCHIVE_TOO_LARGE')
    destination=Path(destination);destination.mkdir(exist_ok=False)
    with zipfile.ZipFile(archive) as z:
        members=z.infolist();seen=set()
        if len(members)>220000 or sum(f.file_size for f in members)>MAX_ARCHIVE_BYTES: raise BackupError('ARCHIVE_TOO_LARGE')
        for f in members:
            name=f.filename
            if name in seen or not re.fullmatch(r'manifest.json|restore-report.json|source.tar.gz|tables/[a-z_]+\.jsonl|files/file_[a-z0-9-]+|database/research\.(sqlite|sql)',name) or f.flag_bits&1 or (f.external_attr>>16)&0o170000==0o120000:
                raise BackupError('UNSAFE_ARCHIVE_MEMBER')
            seen.add(name);target=destination/name;target.parent.mkdir(parents=True,exist_ok=True)
            with z.open(f) as src,target.open('xb') as dst: shutil.copyfileobj(src,dst,1024*1024)

def package_backup(root,destination):
    """Offline browser handoff. No GitHub credentials, requests or publication."""
    root=Path(root).resolve();destination=Path(destination).resolve()
    if destination.exists() or destination.is_relative_to(root): raise BackupError('USE_NEW_OUTPUT_OUTSIDE_BACKUP')
    manifest=load_manifest(root)
    with tempfile.TemporaryDirectory(prefix='owner-package-') as temp:
        restored=Path(temp)/'restored';report=restore(root,restored)
        destination.mkdir(parents=True)
        archive=destination/('owner-backup-'+manifest['backup_id'].removeprefix('backup_')+'.zip')
        paths=[root/'manifest.json',root/'restore-report.json',root/'source.tar.gz',
               *(root/'tables'/(t+'.jsonl') for t in sorted(manifest['tables'])),
               *(root/'files'/f.name for f in sorted((restored/'files').iterdir())),
               *(root/'database'/n for n in ['research.sqlite','research.sql'])]
        with zipfile.ZipFile(archive,'x',compression=zipfile.ZIP_DEFLATED,compresslevel=6,allowZip64=True) as z:
            for path in paths:
                if path.is_symlink() or not path.is_file(): raise BackupError('INVALID_BACKUP_FILE')
                z.write(path,path.relative_to(root).as_posix())
        size=archive.stat().st_size;digest=sha_file(archive)
        if size>MAX_ARCHIVE_BYTES: raise BackupError('ARCHIVE_TOO_LARGE')
        # Verify the actual archive, not just the source directory used to create it.
        unpacked=Path(temp)/'unpacked';unpack_backup(archive,unpacked)
        restore(unpacked,Path(temp)/'packaged-restore')
        if size>VOLUME_BYTES:
            index_path,index=split_archive(archive,destination/'volumes')
            if index['archive_sha256']!=digest: raise BackupError('ARCHIVE_CHANGED_DURING_SPLIT')
            uploads=[index_path,*(index_path.parent/p['name'] for p in index['parts'])]
            entry=index_path.name
        else: uploads=[archive];entry=archive.name
        result={'ok':True,'format':'owner-browser-handoff-v1','backup_id':manifest['backup_id'],
                'snapshot_at':manifest['snapshot_at'],'source':manifest['source'],
                'archive_sha256':digest,'archive_bytes':size,'entry_file':entry,
                'manifest_sha256':sha_file(root/'manifest.json'),
                'table_count':len(manifest['tables']),'row_count':sum(t['rows'] for t in manifest['tables'].values()),
                'files_verified':report['files_verified'],'attachment_states':report['attachment_states'],
                'complete_as_of_snapshot':report.get('complete_as_of_snapshot',False),
                'upload_files':[{'name':p.name,'local_path':str(p.relative_to(destination)),'size_bytes':p.stat().st_size,'sha256':sha_file(p)} for p in uploads],
                'github_published':False,'remote_readback_pass':False,'application_boot_tested':False,
                'instructions':'Upload every upload_files item to a new private draft Release. Download all items into a separate directory. Run verify-readback using this original local handoff. Do not publish or replace an earlier backup.'}
        write_json(destination/'browser-handoff.json',result)
        return result

def verify_browser_readback(package,downloads,output):
    """Validate operator-downloaded bytes; does not attest their remote origin."""
    package=Path(package).resolve();downloads=Path(downloads).resolve();output=Path(output).resolve()
    if downloads==package or downloads.is_relative_to(package): raise BackupError('SEPARATE_DOWNLOAD_DIRECTORY_REQUIRED')
    if output.exists(): raise BackupError('DESTINATION_EXISTS')
    handoff_path=package/'browser-handoff.json'
    if handoff_path.is_symlink() or handoff_path.stat().st_size>128*1024: raise BackupError('INVALID_HANDOFF')
    h=json.loads(handoff_path.read_text(encoding='utf8'))
    if h.get('format')!='owner-browser-handoff-v1' or not 0<h.get('archive_bytes',0)<=MAX_ARCHIVE_BYTES or not 1<=len(h.get('upload_files',[]))<=MAX_VOLUMES+1: raise BackupError('INVALID_HANDOFF')
    names=set()
    for item in h['upload_files']:
        name=item['name']
        if name in names or not re.fullmatch(r'[A-Za-z0-9_.-]+',name) or name in {'.','..'}: raise BackupError('INVALID_HANDOFF')
        names.add(name);path=downloads/name
        if path.is_symlink() or not path.is_file() or path.stat().st_size!=item['size_bytes'] or sha_file(path)!=item['sha256']:
            raise BackupError('READBACK_FILE_MISSING_OR_MISMATCH')
    if h['entry_file'] not in names: raise BackupError('INVALID_HANDOFF')
    with tempfile.TemporaryDirectory(prefix='owner-browser-readback-') as temp:
        temp=Path(temp);archive=downloads/h['entry_file']
        if archive.name.endswith('.volumes.json'):
            merged=temp/'joined.zip';join_archive(archive,merged);archive=merged
        if archive.stat().st_size!=h['archive_bytes'] or sha_file(archive)!=h['archive_sha256']:
            raise BackupError('READBACK_ARCHIVE_MISMATCH')
        unpacked=temp/'unpacked';unpack_backup(archive,unpacked)
        if sha_file(unpacked/'manifest.json')!=h['manifest_sha256']: raise BackupError('READBACK_MANIFEST_MISMATCH')
        report=restore(unpacked,temp/'restored')
        if report['backup_id']!=h['backup_id']: raise BackupError('READBACK_SNAPSHOT_MISMATCH')
    output.mkdir(parents=True)
    result={**report,'snapshot_at':h['snapshot_at'],'archive_sha256':h['archive_sha256'],'archive_bytes':h['archive_bytes'],
            'downloaded_copy_verified':True,'evidence_origin':'operator_browser_download',
            'remote_origin_independently_verified':False,'github_published':False,
            'notice':'Bytes match the original package and offline restore passed. The operator must retain the private Release URL and browser download evidence; this offline command cannot verify GitHub provenance.'}
    write_json(output/'readback-report.json',result);return result

def publish_backup(github,root):
    root=Path(root).resolve();manifest=load_manifest(root);verify_source(root,manifest['source'])
    with tempfile.TemporaryDirectory(prefix='owner-github-') as temp:
        temp=Path(temp);restore(root,temp/'preflight')
        repo=github.require_private();tag='owner-backup-'+manifest['backup_id'].removeprefix('backup_')
        archive=temp/(tag+'.zip')
        file_ids=[p.name for p in (temp/'preflight'/'files').iterdir()]
        paths=[root/'manifest.json',root/'restore-report.json',root/'source.tar.gz',*(root/'tables'/(t+'.jsonl') for t in TABLES),*(root/'files'/fid for fid in sorted(file_ids)),*(root/'database'/name for name in ['research.sqlite','research.sql'])]
        with zipfile.ZipFile(archive,'x',compression=zipfile.ZIP_DEFLATED,compresslevel=6,allowZip64=True) as z:
            for p in paths:
                if p.is_symlink() or not p.is_file(): raise BackupError('INVALID_BACKUP_FILE')
                z.write(p,p.relative_to(root).as_posix())
        size=archive.stat().st_size;digest=sha_file(archive)
        if size>MAX_ARCHIVE_BYTES: raise BackupError('GITHUB_PACKAGE_TOO_LARGE')
        # A new unique draft: never edit/delete an earlier backup release or tag.
        release=github.api('/repos/'+github.repo+'/releases',{'tag_name':tag,'target_commitish':repo['default_branch'],'name':'Owner backup '+manifest['snapshot_at'],'draft':True,'prerelease':False,'body':'Private research backup. Snapshot '+manifest['backup_id']+'. Source tree '+manifest['source']['tree_sha256']+'. Pending download-back and offline restore verification.'})
        if size<=VOLUME_BYTES:
            asset=github.upload(release['id'],archive)
            downloaded=temp/'downloaded.zip';github.download_asset(asset['id'],downloaded,size,digest)
            asset_ids=[asset['id']];volume_count=1
        else:
            index_path,index=split_archive(archive,temp/'volumes')
            if index['archive_sha256']!=digest: raise BackupError('ARCHIVE_CHANGED_DURING_SPLIT')
            asset=github.upload(release['id'],index_path);asset_ids=[asset['id']]
            readback=temp/'readback';readback.mkdir();downloaded=readback/index_path.name
            github.download_asset(asset['id'],downloaded,index_path.stat().st_size,sha_file(index_path))
            for part in index['parts']:
                uploaded=github.upload(release['id'],index_path.parent/part['name']);asset_ids.append(uploaded['id'])
                github.download_asset(uploaded['id'],readback/part['name'],part['size_bytes'],part['sha256'])
            volume_count=len(index['parts'])
        unpack_backup(downloaded,temp/'downloaded');report=restore(temp/'downloaded',temp/'roundtrip-restore')
        github.require_private()
        github.api('/repos/'+github.repo+'/releases/'+str(release['id']),{'draft':False,'body':'PRIVATE BACKUP VERIFIED\nSnapshot: '+manifest['backup_id']+'\nArchive SHA256: '+digest+'\nBytes: '+str(size)+'\nVolumes: '+str(volume_count)+'\nSource tree: '+manifest['source']['tree_sha256']+'\nFiles verified: '+str(report['files_verified'])+'\nGitHub download-back and isolated SQLite/attachment restore: PASS\nProduction application boot / identity migration: NOT TESTED'},method='PATCH')
        result={'ok':True,'backup_id':manifest['backup_id'],'github_repository':github.repo,'github_release_id':release['id'],'github_asset_id':asset['id'],'github_asset_ids':asset_ids,'volume_count':volume_count,'archive_sha256':digest,'archive_bytes':size,'files_verified':report['files_verified'],'local_restore_pass':True,'github_readback_pass':True,'production_application_restore_pass':False,'url':'https://github.com/'+github.repo+'/releases/tag/'+tag}
        write_json(root/'github-report.json',result);return result

def report_to_site(client,root,result):
    m=load_manifest(root)
    fields={k:result[k] for k in ['files_verified','local_restore_pass','github_repository','github_release_id','archive_sha256','archive_bytes','github_readback_pass'] if k in result}
    return client.call('report',params={'id':m['backup_id']},data={'manifest_sha256':sha_file(Path(root)/'manifest.json'),**fields})

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);sub=p.add_subparsers(dest='command',required=True)
    sub.add_parser('workflow',help='Read the latest procedure through the existing authenticated API; no browser login')
    r=sub.add_parser('refresh');r.add_argument('--destination',required=True)
    k=sub.add_parser('package');k.add_argument('--backup',required=True);k.add_argument('--output',required=True)
    v=sub.add_parser('verify-readback');v.add_argument('--package',required=True);v.add_argument('--downloads',required=True);v.add_argument('--output',required=True)
    f=sub.add_parser('fetch');f.add_argument('--output',required=True);f.add_argument('--resume',action='store_true')
    g=sub.add_parser('publish');g.add_argument('--backup',required=True);g.add_argument('--repository',required=True);g.add_argument('--report-to-site',action='store_true')
    u=sub.add_parser('unpack');u.add_argument('--archive',required=True);u.add_argument('--destination',required=True)
    a=p.parse_args()
    try:
        if a.command=='workflow': result=read_workflow(ForumBackup())
        elif a.command=='refresh': result=refresh_client(ForumBackup(),a.destination)
        elif a.command=='package': result=package_backup(a.backup,a.output)
        elif a.command=='verify-readback': result=verify_browser_readback(a.package,a.downloads,a.output)
        elif a.command=='fetch': result=fetch_backup(ForumBackup(),a.output,a.resume)
        elif a.command=='unpack':
            unpack_backup(a.archive,a.destination);result={'ok':True,'unpacked':a.destination,'notice':'Run restore_portable.py to verify the dataset in a new offline directory.'}
        else:
            result=publish_backup(Github(a.repository),a.backup)
            if a.report_to_site:
                try: result['site_report_saved']=report_to_site(ForumBackup(),a.backup,result).get('ok',False)
                except Exception: result['site_report_saved']=False
        print(json.dumps(result,ensure_ascii=False))
    except Exception as e:
        # No raw HTTP bodies, signed URLs, credential values or request headers in logs.
        code=str(e) if isinstance(e,BackupError) else type(e).__name__
        print(json.dumps({'ok':False,'error':code,'notice':'No automatic retry. Existing backups and production research are unchanged. Partial local files or a draft Release are not a complete backup.'}));raise SystemExit(1)
