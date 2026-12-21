"""Bounded binary volumes for a ZIP; streaming SHA256 and no network or overwrite."""
import hashlib
import json
from pathlib import Path
import re
from backup_limits import MAX_ARCHIVE_BYTES, MAX_VOLUMES, VOLUME_BYTES
from backup_transport import BackupError

def digest_file(path):
    with Path(path).open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()

def split_archive(archive, destination, volume_bytes=None):
    archive=Path(archive);destination=Path(destination)
    limit=VOLUME_BYTES if volume_bytes is None else volume_bytes
    size=archive.stat().st_size
    if archive.is_symlink() or not archive.is_file() or not re.fullmatch(r'[A-Za-z0-9_-]+\.zip',archive.name):
        raise BackupError('INVALID_ARCHIVE')
    if not isinstance(limit,int) or not 1<=limit<=VOLUME_BYTES or not 0<size<=MAX_ARCHIVE_BYTES or (size+limit-1)//limit>MAX_VOLUMES:
        raise BackupError('ARCHIVE_TOO_LARGE')
    destination.mkdir(exist_ok=False)
    parts=[];whole=hashlib.sha256();total=0
    with archive.open('rb') as source:
        for number in range(1,(size+limit-1)//limit+1):
            name=archive.name+f'.part{number:04d}';h=hashlib.sha256();n=0
            with (destination/name).open('xb') as target:
                while n<limit:
                    chunk=source.read(min(1024*1024,limit-n))
                    if not chunk:break
                    target.write(chunk);h.update(chunk);whole.update(chunk);n+=len(chunk)
            total+=n;parts.append({'name':name,'size_bytes':n,'sha256':h.hexdigest()})
        if total!=size or source.read(1):raise BackupError('ARCHIVE_CHANGED_DURING_SPLIT')
    index={'format':'owner-backup-volumes-v1','archive_name':archive.name,'archive_bytes':size,'archive_sha256':whole.hexdigest(),'parts':parts}
    path=destination/(archive.name+'.volumes.json')
    with path.open('x',encoding='utf8') as f:json.dump(index,f,ensure_ascii=False,indent=2)
    return path,index

def load_volume_index(index_path):
    path=Path(index_path)
    if path.is_symlink() or not path.is_file() or path.stat().st_size>64*1024:
        raise BackupError('INVALID_VOLUME_INDEX')
    try:
        index=json.loads(path.read_text(encoding='utf8'))
        if not (set(index)=={'format','archive_name','archive_bytes','archive_sha256','parts'}): raise ValueError('Invalid volume index')
        if not (index['format']=='owner-backup-volumes-v1'): raise ValueError('Invalid volume index')
        if not (re.fullmatch(r'[A-Za-z0-9_-]+\.zip',index['archive_name'])): raise ValueError('Invalid volume index')
        if not (type(index['archive_bytes']) is int and 0<index['archive_bytes']<=MAX_ARCHIVE_BYTES): raise ValueError('Invalid volume index')
        if not (re.fullmatch(r'[a-f0-9]{64}',index['archive_sha256'])): raise ValueError('Invalid volume index')
        if not (isinstance(index['parts'],list) and 1<=len(index['parts'])<=MAX_VOLUMES): raise ValueError('Invalid volume index')
        total=0
        for n,part in enumerate(index['parts'],1):
            if not (set(part)=={'name','size_bytes','sha256'}): raise ValueError('Invalid volume index')
            if not (part['name']==index['archive_name']+f'.part{n:04d}'): raise ValueError('Invalid volume index')
            if not (type(part['size_bytes']) is int and 0<part['size_bytes']<=VOLUME_BYTES): raise ValueError('Invalid volume index')
            if not (re.fullmatch(r'[a-f0-9]{64}',part['sha256'])): raise ValueError('Invalid volume index')
            total+=part['size_bytes']
        if not (total==index['archive_bytes']): raise ValueError('Invalid volume index')
    except (ValueError,TypeError,KeyError,AssertionError):
        raise BackupError('INVALID_VOLUME_INDEX') from None
    return index

def join_archive(index_path, destination):
    index_path=Path(index_path);index=load_volume_index(index_path);destination=Path(destination)
    if destination.exists() or destination.is_symlink():raise BackupError('DESTINATION_EXISTS')
    whole=hashlib.sha256();total=0
    # Exclusive creation; a failed join deletes only the output created here.
    with destination.open('xb') as target:
        try:
            for part in index['parts']:
                path=index_path.parent/part['name']
                if path.is_symlink() or not path.is_file() or path.stat().st_size!=part['size_bytes']:
                    raise BackupError('VOLUME_MISSING_OR_SIZE_MISMATCH')
                h=hashlib.sha256();n=0
                with path.open('rb') as source:
                    while chunk:=source.read(1024*1024):
                        n+=len(chunk)
                        if n>part['size_bytes']:raise BackupError('VOLUME_SIZE_MISMATCH')
                        target.write(chunk);h.update(chunk);whole.update(chunk);total+=len(chunk)
                if n!=part['size_bytes'] or h.hexdigest()!=part['sha256']:
                    raise BackupError('VOLUME_CHECKSUM_MISMATCH')
            if total!=index['archive_bytes'] or whole.hexdigest()!=index['archive_sha256']:
                raise BackupError('ARCHIVE_CHECKSUM_MISMATCH')
        except Exception:
            target.close();destination.unlink();raise
    return index
