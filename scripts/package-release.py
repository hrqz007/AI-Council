"""Package only reviewed paths after checking their bytes again. Uses no Git state."""
from pathlib import Path
import hashlib
import json
import os
import subprocess
import zipfile

root = Path(__file__).resolve().parents[1]
os.chdir(root)
subprocess.run(['node', 'scripts/check-release.mjs'], check=True)
manifest = Path('RELEASE-FILES.json').read_bytes()
rows = json.loads(manifest) + [{'path':'RELEASE-FILES.json','sha256':hashlib.sha256(manifest).hexdigest()}]
out = Path('outputs')
out.mkdir(exist_ok=True)
assert not out.is_symlink()
name = 'AI-Council-1.1.0'
target = out / (name + '.zip')
with zipfile.ZipFile(target, 'x', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for row in sorted(rows,key=lambda r:r['path']):
        p=Path(row['path'])
        if p.is_absolute() or '..' in p.parts or p.resolve()!=root/p or p.is_symlink():
            raise ValueError('Unsafe source path')
        content=p.read_bytes()
        if hashlib.sha256(content).hexdigest()!=row['sha256']:
            raise ValueError('Changed source file '+str(p))
        entry=zipfile.ZipInfo(name+'/'+p.as_posix(),(2026,12,21,0,0,0))
        entry.create_system=3
        entry.external_attr=(0o100755 if p.suffix=='.sh' else 0o100644)<<16
        z.writestr(entry,content,compress_type=zipfile.ZIP_DEFLATED,compresslevel=9)
with zipfile.ZipFile(target) as z:
    if z.testzip() or len(z.infolist())!=len(rows):
        raise ValueError('Archive verification failed')
print(target,len(rows),'files','sha256',hashlib.sha256(target.read_bytes()).hexdigest())
