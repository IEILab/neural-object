"""Package the interactive starter scene and individually usable inferred poses."""

import gzip
import json
import struct
from pathlib import Path

import fast_simplification
import numpy as np
from scipy.spatial import cKDTree


SITE = Path(__file__).resolve().parents[3]
LAB = SITE / 'assets/lab'
REPRESENTATION = SITE / 'assets/representation'


def encode_json(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode()


def write(path, payload):
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_bytes(payload)
    temporary.replace(path)


def preview_geometry(path):
    payload = path.read_bytes()
    magic, count, face_count, version = struct.unpack_from('<4sIII', payload)
    assert magic == b'AWRG' and version == 1 and len(payload) == 16 + count * 32 + face_count * 12
    positions = np.frombuffer(payload, '<f4', count=count * 3, offset=16).reshape(-1, 3)
    faces = np.frombuffer(payload, '<u4', count=face_count * 3, offset=16 + count * 12).reshape(-1, 3)
    joints = np.frombuffer(payload, 'u1', count=count * 4, offset=16 + count * 12 + face_count * 12).reshape(-1, 4)
    weights = np.frombuffer(payload, '<f4', count=count * 4, offset=16 + count * 16 + face_count * 12).reshape(-1, 4)
    coarse_vertices, coarse_faces = fast_simplification.simplify(
        positions.astype(np.float64), faces.astype(np.int32), target_count=2600, agg=5,
    )
    _, source_indices = cKDTree(positions).query(coarse_vertices)
    return b''.join((
        struct.pack('<4sIII', b'AWRG', len(coarse_vertices), len(coarse_faces), 1),
        coarse_vertices.astype('<f4').tobytes(), coarse_faces.astype('<u4').tobytes(),
        joints[source_indices].tobytes(), weights[source_indices].tobytes(),
    ))


def build_workspace():
    catalog = {obj['id']: obj for obj in json.loads((REPRESENTATION / 'catalog.json').read_text())}
    parts, entries = [], []
    for path in sorted((LAB / 'sdf').glob('*.bin')):
        source = catalog[path.stem]
        descriptor = json.loads((REPRESENTATION / source['constraints']).read_text())
        binary = preview_geometry(path)
        entries.append({'source': source, 'descriptor': descriptor, 'size': len(binary)})
        parts.append(binary)
    header = encode_json(entries)
    header += b' ' * (-len(header) % 4)
    path = LAB / 'workspace-start.bin.gz'
    write(path, gzip.compress(struct.pack('<I', len(header)) + header + b''.join(parts), mtime=0))
    print(path.name, path.stat().st_size)


def split_rigs():
    rigs = json.loads((LAB / 'rigs.json').read_text())
    output = LAB / 'rigs'
    output.mkdir(exist_ok=True)
    files = {'left': rigs['left'], 'right-arm': rigs['right']['arm'], 'xhand': rigs['right']['hand'],
             'allegro': rigs['allegro'], 'sharpa': rigs['sharpa']}
    for name, data in files.items():
        write(output / f'{name}.json', encode_json(data))


def pack_poses():
    for manifest_path in sorted((LAB / 'poses').glob('*.json')):
        manifest = json.loads(manifest_path.read_text())
        original = gzip.decompress((manifest_path.parent / manifest['geometry']).read_bytes())
        magic, version, count, _ = struct.unpack_from('<4sIII', original)
        start = 16 + (count + 1) * 4
        offsets = struct.unpack_from(f'<{count + 1}I', original, 16)
        assert magic == b'AWPS' and version == 1 and count == len(manifest['states'])
        assert offsets[0] == 0 and start + offsets[-1] == len(original)
        name = f'{manifest_path.stem}.pack'
        packets, data, offset = [], [], 0
        for a, b in zip(offsets, offsets[1:]):
            frame = original[start+a:start+b]
            packet = gzip.compress(struct.pack('<4sIIIII', b'AWPS', 1, 1, 0, 0, len(frame)) + frame, mtime=0)
            packets.append([offset, len(packet)])
            data.append(packet)
            offset += len(packet)
        write(manifest_path.parent / name, b''.join(data))
        manifest.update(packedGeometry=name, packets=packets)
        write(manifest_path, encode_json(manifest) + b'\n')
        print(name, count, 'packets', offset, 'bytes')


if __name__ == '__main__':
    build_workspace()
    split_rigs()
    pack_poses()
