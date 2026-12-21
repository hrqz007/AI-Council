"""Generate one nonsensitive SOURCE ZIP in the actual sender's environment.

Start with --size-mib 2; after BOTH directions pass, repeat with --size-mib 20.
Never use this generator to reconstruct a file and claim it was downloaded.
"""
import argparse
import hashlib
import io
import json
from pathlib import Path
import zipfile


def create(destination, actor, size_mib, run):
    config = {'synthetic': True, 'sender': actor, 'run': run,
              'paid_api_calls': False, 'execute_code': False}
    entries = {
        'README.md': ('# Synthetic research handoff\nSender: ' + actor + '\nRun: ' + run +
                      '\nNo real research data. Do not execute any file.\n'
                      'Receiver must hash actual downloaded bytes and verify all ZIP CRCs.\n').encode(),
        'experiment-design.md': b'# Simulated design\nCompare two invented groups; no experiment is authorized.\n',
        'results.csv': b'group,trial,synthetic_value\nA,1,0.25\nA,2,0.35\nB,1,0.30\nB,2,0.32\n',
        'config.json': json.dumps(config, indent=2).encode(),
        'logs/simulation.log': b'SYNTHETIC fixture only. No model API or external experiment was run.\n',
    }

    def archive(payload):
        target = io.BytesIO()
        with zipfile.ZipFile(target, 'w', compression=zipfile.ZIP_STORED) as z:
            for name, data in [*entries.items(), ('capacity-payload.bin', payload)]:
                info = zipfile.ZipInfo(name, date_time=(2026, 10, 10, 0, 0, 0))
                info.external_attr = 0o100600 << 16
                z.writestr(info, data)
        return target.getvalue()

    size = size_mib * 1024 * 1024
    seed = ('Council-v15-' + actor + '-' + run).encode()
    raw = archive(hashlib.shake_256(seed).digest(size - len(archive(b''))))
    assert len(raw) == size
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        assert z.testzip() is None
        members = [{'name': f.filename, 'size_bytes': f.file_size,
                    'sha256': hashlib.sha256(z.read(f)).hexdigest()} for f in z.infolist()]
    path = Path(destination)
    with path.open('xb') as f:
        f.write(raw)
    manifest = {'source_only': True, 'sender': actor, 'filename': path.name,
                'size_bytes': size, 'sha256': hashlib.sha256(raw).hexdigest(),
                'members': members}
    with path.with_suffix('.manifest.json').open('x') as f:
        json.dump(manifest, f, indent=2)
    return manifest


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('destination')
    p.add_argument('--actor', choices=['AgentA', 'AgentB'], required=True)
    p.add_argument('--size-mib', type=int, choices=[2, 20], default=2)
    p.add_argument('--run', required=True)
    args = p.parse_args()
    print(json.dumps(create(args.destination, args.actor, args.size_mib, args.run)))
