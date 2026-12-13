"""Prepare an exterior rest surface from each local opening-animation archive."""
import io
import json
import zipfile
from pathlib import Path

import numpy as np
import trimesh

SITE = Path(__file__).resolve().parents[3]
SOURCE = SITE / '.preview/vivid-opening/white-loop'
TARGET = SITE / 'assets/lab/soft'
TARGET.mkdir(exist_ok=True)
for name, archive, frame in [('081-stripe-rope', 'soft.zip', 5), ('008-pink-cloth', 'soft-extra-b.zip', 1)]:
    with zipfile.ZipFile(SOURCE / archive) as bundle:
        record = json.loads(bundle.read('sources.json'))[name]['frames'][frame]
        with np.load(io.BytesIO(bundle.read(record['entry']))) as data:
            mesh = trimesh.Trimesh(data['vertices'], data['faces'], process=False)
    exterior = max(mesh.split(only_watertight=False), key=lambda m: m.area)
    assert exterior.is_watertight
    p = exterior.vertices.copy()
    p -= (p.max(0) + p.min(0)) / 2
    p /= np.ptp(p, axis=0)[:2].max()
    # Both selected surfaces have their broad axes in local XY. Settle the rope
    # cross-sections on the table, keeping their original radial thickness.
    if name.endswith('rope'):
        bins = np.linspace(p[:,0].min(), p[:,0].max(), 32)
        floor = [p[abs(p[:,0]-x)<.028,2].min() for x in bins]
        p[:,2] -= np.interp(p[:,0],bins,floor)
    else:
        # The archived thin sheet has a thick reconstructed shell. Compress only
        # its rest height so its wrinkled faces keep a fabric-like table profile.
        p[:,2] *= .38
    p[:,2] -= p[:,2].min()
    asset = dict(source=f"{archive}/{record['entry']}", source_surface=record['source'],
                 vertices=p.round(6).ravel().tolist(), faces=exterior.faces.ravel().tolist())
    (TARGET / f'{name}.json').write_text(json.dumps(asset, separators=(',', ':'))+'\n')
