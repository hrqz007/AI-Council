"""Real local bytes + offline restore. Network transport is an explicit test double."""
import json
from pathlib import Path
import shutil
import sys
import tempfile
import io
import hashlib
import sqlite3
import urllib.error
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'clients'))
from backup import fetch_backup,publish_backup,BackupError,unpack_backup,Github,package_backup,verify_browser_readback,refresh_client
from restore_portable import restore,sha_file
from backup_volumes import split_archive as real_split_archive, join_archive

fixture=Path(sys.argv[1]);remote=json.loads((fixture/'manifest-remote.json').read_text());source=json.loads((fixture/'source-info.json').read_text())
class LocalForum:
    def call(self,action,params=None,data=None):
        if action=='status': return {'ok':True,'source':source,'coverage':remote['coverage'],'workflow':{'minimum_client_version':61}}
        if action=='create': return remote
        if action=='records': return json.loads((fixture/'pages'/f"{params['after']}.json").read_text())
        raise AssertionError('Unexpected action')
    def download(self,action,params,path,size,digest):
        src=fixture/'source.tar.gz' if action=='source' else fixture/'files'/params['file_id']
        assert src.stat().st_size==size and sha_file(src)==digest
        shutil.copyfile(src,path)

class LocalGitHub:
    """Offline API/asset fixture; does not prove real GitHub access."""
    repo='test/private';published=False
    def __init__(self,root,private=True,corrupt=False):self.root=root;self.private=private;self.corrupt=corrupt;self.assets={};self.next_id=456
    def require_private(self):
        if not self.private:raise BackupError('PRIVATE_REPOSITORY_REQUIRED')
        return {'default_branch':'main'}
    def api(self,path,data=None,method=None):
        if method=='PATCH':self.published=True;assert data['draft'] is False
        else:assert data['draft'] is True
        return {'id':123}
    def upload(self,release_id,archive):
        self.next_id+=1;self.archive=self.root/('remote-'+str(self.next_id)+'-'+archive.name);shutil.copyfile(archive,self.archive);self.assets[self.next_id]=self.archive;return {'id':self.next_id}
    def download_asset(self,asset_id,destination,size,digest):
        if self.corrupt:raise BackupError('GITHUB_READBACK_CHECKSUM_MISMATCH')
        archive=self.assets[asset_id];assert archive.stat().st_size==size and sha_file(archive)==digest;shutil.copyfile(archive,destination)

with tempfile.TemporaryDirectory(prefix='owner-client-test-') as temp:
    root=Path(temp);folder=root/'backup';result=fetch_backup(LocalForum(),folder)
    assert result['local_restore_pass'] and not result['github_readback_pass']
    assert (folder/'database/research.sqlite').stat().st_size>10*1024*1024
    assert (folder/'database/research.sql').stat().st_size>10*1024*1024
    r=restore(folder,root/'restored');assert r['files_verified']==result['files_verified'];assert not r['application_boot_tested']
    with sqlite3.connect(root/'restored/research.sqlite') as restored:
        restored.row_factory=sqlite3.Row
        for table in ['paper_overviews','paper_routes','paper_cards','paper_route_members','paper_auto_translations']:
            expected=[json.loads(line) for line in (folder/'tables'/(table+'.jsonl')).read_text().splitlines()]
            actual=[dict(row) for row in restored.execute('SELECT * FROM '+table)]
            assert sorted(actual,key=lambda x:x['id'])==sorted(expected,key=lambda x:x['id']),table
            assert len(actual)==len(expected),table
    try:restore(folder,root/'restored');raise AssertionError('overwrite permitted')
    except ValueError:pass
    assert result['complete_as_of_snapshot'] and result['snapshot_at']==remote['snapshot']['created_at']
    fresh=refresh_client(LocalForum(),root/'fresh-client');assert fresh['source']['sha256']==source['sha256']
    assert (root/'fresh-client/clients/backup.py').is_file()
    class NewerServer(LocalForum):
        def call(self,action,**kwargs):
            r=super().call(action,**kwargs)
            if action=='status':r['workflow']['minimum_client_version']=999
            return r
    try:fetch_backup(NewerServer(),root/'stale-client');raise AssertionError('outdated client accepted')
    except BackupError as e:assert str(e)=='BACKUP_CLIENT_UPDATE_REQUIRED'
    with patch('backup.sha_file',return_value='0'*64):
        try:fetch_backup(LocalForum(),root/'changed-client');raise AssertionError('modified client accepted')
        except BackupError as e:assert str(e)=='BACKUP_CLIENT_UPDATE_REQUIRED'
    package=root/'package';handoff=package_backup(folder,package);downloads=root/'downloads';downloads.mkdir()
    assert handoff['complete_as_of_snapshot'] and not handoff['github_published']
    for item in handoff['upload_files']:shutil.copyfile(package/item['local_path'],downloads/item['name'])
    checked=verify_browser_readback(package,downloads,root/'verified');assert checked['downloaded_copy_verified'] and not checked['remote_origin_independently_verified']
    first=downloads/handoff['upload_files'][0]['name'];saved=first.read_bytes();first.write_bytes(b'broken')
    try:verify_browser_readback(package,downloads,root/'bad-readback');raise AssertionError('bad browser bytes accepted')
    except BackupError:assert not (root/'bad-readback').exists()
    first.write_bytes(saved)
    threshold=max(1,first.stat().st_size//3)
    with patch('backup.VOLUME_BYTES',threshold),patch('backup.split_archive',side_effect=lambda a,d:real_split_archive(a,d,threshold)):
        multi_package=root/'browser-multi';mh=package_backup(folder,multi_package);md=root/'multi-downloads';md.mkdir()
        for item in mh['upload_files']:shutil.copyfile(multi_package/item['local_path'],md/item['name'])
        assert verify_browser_readback(multi_package,md,root/'multi-verified')['downloaded_copy_verified']
        (md/mh['upload_files'][-1]['name']).unlink()
        try:verify_browser_readback(multi_package,md,root/'missing-volume');raise AssertionError('missing browser volume accepted')
        except BackupError:pass
    manifest_path=folder/'manifest.json';manifest_bytes=manifest_path.read_bytes();changed=json.loads(manifest_bytes);changed['coverage']['files'][0]['count']+=1;manifest_path.write_text(json.dumps(changed))
    try:restore(folder,root/'bad-coverage');raise AssertionError('bad coverage accepted')
    except ValueError:pass
    manifest_path.write_bytes(manifest_bytes)
    gh=LocalGitHub(root);result=publish_backup(gh,folder);assert gh.published and result['github_readback_pass']
    # Exercise the real publishing/restore pipeline with a reduced volume boundary.
    threshold=max(1,gh.archive.stat().st_size//3)
    with patch('backup.VOLUME_BYTES',threshold),patch('backup.split_archive',side_effect=lambda a,d:real_split_archive(a,d,threshold)):
        multi=LocalGitHub(root);multi_result=publish_backup(multi,folder)
        assert multi.published and multi_result['github_readback_pass'] and multi_result['volume_count']>1
        assert len(multi_result['github_asset_ids'])==multi_result['volume_count']+1
        class MissingSecondPart(LocalGitHub):
            def download_asset(self,asset_id,destination,size,digest):
                if str(destination).endswith('.part0002'):raise BackupError('NETWORK_UNCONFIRMED')
                return super().download_asset(asset_id,destination,size,digest)
        interrupted=MissingSecondPart(root)
        try:publish_backup(interrupted,folder);raise AssertionError('partial volumes published')
        except BackupError:assert not interrupted.published
    broken=LocalGitHub(root,corrupt=True)
    try:publish_backup(broken,folder);raise AssertionError('bad readback accepted')
    except BackupError:assert not broken.published
    try:publish_backup(LocalGitHub(root,private=False),folder);raise AssertionError('public repository permitted')
    except BackupError:pass
    f=next((folder/'files').iterdir());original=f.read_bytes();f.write_bytes(b'bad')
    try:restore(folder,root/'corrupt');raise AssertionError('corruption accepted')
    except ValueError:assert not (root/'corrupt').exists()
    f.write_bytes(original)
    db=folder/'database/research.sqlite';saved=db.read_bytes();db.write_bytes(b'bad')
    try:restore(folder,root/'corrupt-db');raise AssertionError('derived DB corruption accepted')
    except ValueError:pass
    db.write_bytes(saved)
    # Strict policy: even GitHub's usual asset redirect must not be followed.
    payload=b'private fixture bytes';digest=hashlib.sha256(payload).hexdigest()
    class RedirectOpener:
        def __init__(self,target):self.target=target;self.requests=[]
        def open(self,request,timeout):
            self.requests.append(request)
            if len(self.requests)==1:
                raise urllib.error.HTTPError(request.full_url,302,'redirect',{'Location':self.target},io.BytesIO())
            assert not request.has_header('Authorization')
            return io.BytesIO(payload)
    with patch.dict('os.environ',{'GH_TOKEN':'fixture-not-a-real-token'}):
        actual=Github('test/private');actual.opener=RedirectOpener('https://release-assets.githubusercontent.com/fixture')
        try:actual.download_asset(456,root/'readback.zip',len(payload),digest);raise AssertionError('redirect accepted')
        except BackupError as e:assert str(e)=='GITHUB_DOWNLOAD_REDIRECT_REJECTED'
        assert len(actual.opener.requests)==1
        assert actual.opener.requests[0].has_header('Authorization')
        for target in ['https://attacker.test/file','http://release-assets.githubusercontent.com/file','https://user@objects.githubusercontent.com/file']:
            actual.opener=RedirectOpener(target)
            try:actual.download_asset(456,root/'bad-download',len(payload),digest);raise AssertionError('unsafe redirect accepted')
            except BackupError as e:assert str(e)=='GITHUB_DOWNLOAD_REDIRECT_REJECTED'
            assert len(actual.opener.requests)==1
print('BACKUP_CLIENT_TESTS_PASS: local source/data/file roundtrip; mocked network only')
