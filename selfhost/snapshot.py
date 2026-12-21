"""Cold snapshots are private. Always restore into a new directory."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import sys

os.umask(0o077)
mode, path = sys.argv[1:]
state = Path(os.environ['COUNCIL_DATA'])
snapshot = Path(path)
repo = Path.cwd()
name = 'SHA256.json'


def require(condition, reason):
    if not condition:
        raise SystemExit(reason)


def inventory(folder):
    files = {}
    for entry in sorted(folder.rglob('*')):
        require(not entry.is_symlink(), 'Links are not accepted')
        if entry.is_dir():
            continue
        require(entry.is_file(), 'Only regular files are supported')
        if entry == folder / name:
            continue
        with entry.open('rb') as src:
            files[entry.relative_to(folder).as_posix()] = hashlib.file_digest(src, 'sha256').hexdigest()
    require({'identity.json', 'council.sqlite'} <= files.keys(), 'Incomplete instance')
    require(not (folder / 'setup.key').exists(), 'Complete the first login before backup')
    require(all((folder / d).is_dir() for d in ('parts', 'objects')), 'Missing storage directory')
    return files


require(mode in ('backup', 'restore'), 'Invalid command')
for folder in (state, snapshot):
    require(folder.resolve() == folder and repo != folder and repo not in folder.parents
            and folder not in repo.parents, 'Use canonical absolute paths outside the repository')
require(snapshot != state and snapshot not in state.parents and state not in snapshot.parents,
        'Separate the snapshot from live state')
source, target = (state, snapshot) if mode == 'backup' else (snapshot, state)
require(source.is_dir() and not target.exists() and not target.is_symlink(), 'Refusing to overwrite')
require(source.stat().st_uid == os.getuid() and source.stat().st_mode & 0o777 == 0o700,
        'Source must be private')
expected = inventory(source)
if mode == 'restore':
    require(json.loads((source / name).read_text()) == expected, 'Snapshot checksum mismatch')
else:
    require(not (source / name).exists(), 'Unexpected snapshot manifest in live state')

# Reserve the destination without replacing anything, even if another process wins the race.
target.mkdir(mode=0o700, parents=True, exist_ok=False)
try:
    for d in ('objects', 'parts'):
        (target / d).mkdir()
    for filename in expected:
        dest = target / filename
        dest.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        shutil.copyfile(source / filename, dest)
    require(inventory(target) == expected, 'Copy checksum mismatch')
    db = sqlite3.connect((target / 'council.sqlite').as_uri()+'?mode=ro', uri=True)
    try:
        require(db.execute('PRAGMA integrity_check').fetchall() == [('ok',)], 'Database integrity failure')
        require(not db.execute('PRAGMA foreign_key_check').fetchall(), 'Broken reference')
        for key, size, digest in db.execute("SELECT object_key,size_bytes,sha256 FROM attachments WHERE state='READY'"):
            obj = 'objects/' + hashlib.sha256(key.encode()).hexdigest()
            require(expected.get(obj) == digest and (target / obj).stat().st_size == size, 'Missing or damaged attachment')
    finally:
        db.close()
    # SQLite may create transient WAL metadata while reading. Preserve original bytes.
    for suffix in ('-wal', '-shm'):
        file = 'council.sqlite' + suffix
        if file not in expected:
            (target / file).unlink(missing_ok=True)
        elif (target / file).exists():
            shutil.copyfile(source / file, target / file)
    require(inventory(target) == expected, 'Verification changed files')
    if mode == 'backup':
        (target / name).write_text(json.dumps(expected, indent=2)+'\n')
except BaseException:
    shutil.rmtree(target)
    raise
print('Verified', mode, len(expected), 'private files. Keep offline and encrypted.')
