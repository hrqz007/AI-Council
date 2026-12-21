"""Create the nonsensitive 20 MiB source fixture, never a downloaded-file proof.

The fixed, non-secret seed makes local regression data reproducible without
adding 20 MiB to Git. Acceptance must read the ACTUAL MCP-delivered bytes.
"""
import argparse
import hashlib
import io
import json
from pathlib import Path
import zipfile

SIZE = 20 * 1024 * 1024
README = (b'COUNCIL MCP 20 MiB DIRECT TRIAL\n'
          b'Non-sensitive deterministic payload; nothing here is executable.\n'
          b'Acceptance requires actual MCP-delivered bytes, never regenerated data.\n')


def archive(payload):
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_STORED) as z:
        for name, data in [('README.txt', README), ('payload.bin', payload)]:
            info = zipfile.ZipInfo(name, date_time=(2026, 10, 10, 0, 0, 0))
            info.external_attr = 0o100600 << 16
            z.writestr(info, data)
    return out.getvalue()


def make_probe(destination):
    payload_size = SIZE - len(archive(b''))
    payload = hashlib.shake_256(b'Council-nonsensitive-MCP-20MiB-20261010-01').digest(payload_size)
    raw = archive(payload)
    assert len(raw) == SIZE
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        assert z.testzip() is None
        members = [{'name': i.filename, 'size_bytes': i.file_size,
                    'sha256': hashlib.sha256(z.read(i)).hexdigest()} for i in z.infolist()]
    target = Path(destination)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(raw)
    manifest = {'filename': target.name, 'size_bytes': len(raw),
                'sha256': hashlib.sha256(raw).hexdigest(), 'members': members,
                'generated_source_only': True, 'external_sessions': 'UNVERIFIED'}
    target.with_suffix('.json').write_text(json.dumps(manifest, indent=2) + '\n')
    return manifest


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('destination')
    print(json.dumps(make_probe(parser.parse_args().destination)))
