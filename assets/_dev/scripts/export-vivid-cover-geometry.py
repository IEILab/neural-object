"""Export compact render inputs from retained WorldString inference caches.

Run on the data host and redirect stdout to a local ZIP. The source caches are
read-only. Each frame keeps its original surface or occupancy samples.
"""

import argparse
import io
import json
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

import fast_simplification
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.ndimage import gaussian_filter
from skimage.measure import marching_cubes


DEMOS = Path('/workspace/worldstring-demos')
VIZ = Path('/workspace/worldstring-general/viz')
FULL = DEMOS / 'library50-full256-20261029'
POLISHED = DEMOS / 'zoo-polish-20261030'
SOFT = DEMOS / 'page-hd-20261028/soft'
SKIN = VIZ / 'skinning_pose_gallery_approved'
EXTRA = VIZ / 'general_gallery20/skinning_extra'
RIGID = VIZ / 'general_gallery20/rigid_poses'
GENERAL = VIZ.parent
SOFT_PREDICTIONS = GENERAL / 'runs/ws_deform30_single_episode40k_20260919/test_step_040000'
SOFT_DATA = GENERAL / 'data/ws_deform30_single_episode_20260919'
SOFT_POOLS = (
    '001-rope', '009-yellow-cloth', '010-orange-cloth', '011-green-cloth',
    '023-cleaning-cloth', '024-glass-cleaner-cloth', '044-doll', '050-boxing',
    '057-kitchen-sponge', '092-squirrel', '100-puppet', '120-bread-plush',
    '125-rabbit', '128-stress-cube', '163-bear', '168-cat-big', '171-penguin',
)
SOURCES = {
    **{name: (FULL / name, 'mesh', 'y-up') for name in (
        'allegro_hand_v3', 'franka_panda', 'rubikscube', 'anymal_c', 'globe',
        'partnet_lamp_16208', 'partnet_oven_7187', 'partnet_dishwasher_11622',
        'aloha', 'book', 'cardboardbox', 'kinova_gen3', 'laptop',
        'partnet_door_8997', 'partnet_switch_100935', 'partnet_toilet_102676',
        'shadow_dexee', 'spot_with_arm', 'treasurebox', 'unitree_go2', 'unitree_h1',
    )},
    **{name: (SOFT / name, 'mesh', 'y-up') for name in (
        '164-sheep', '045-cat', '043-dog', '051-cube', '095-watermelon',
        '096-octopus', '121-croissant-plush', '081-stripe-rope', '056-makeup-sponge',
        '008-pink-cloth',
    )},
    **{name: (POLISHED / name, 'mesh', 'y-up') for name in (
        '049-ball', '097-pillow', '188-foam-roll-small',
    )},
    **{name: ((SKIN if (SKIN / name / 'cache').is_dir() else EXTRA) / name / 'cache',
              'points', 'y-up' if name.startswith('smpl') else 'z-up')
       for name in ('smal_equidae', 'smal_felidae', 'smal_canidae',
                    'smal_bovidae', 'smal_hippopotamidae', 'smpl_female', 'smpl_male')},
    **{name: (RIGID / name / 'cache', 'points', 'z-up') for name in (
        'xhand_right', 'clamp', 'microwave', 'tripod', 'foldingrule',
    )},
    **{name: (RIGID / name / 'cache', 'points', 'y-up') for name in (
        'partnet_storagefurniture_46403', 'partnet_window_103051',
    )},
    **{name: (POLISHED / name, 'raw', 'y-up') for name in (
        'ikea', 'partnet_refrigerator_10036',
    )},
    **{name: (SOFT_PREDICTIONS, 'volume', 'y-up') for name in SOFT_POOLS},
}


def compact(verts, faces, limit):
    """Cull tiny components by area and retain significant detached parts."""
    edges = faces[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2)
    graph = coo_matrix(
        (np.ones(len(edges), dtype=np.bool_), edges.T),
        shape=(len(verts), len(verts)),
    ).tocsr()
    count, labels = connected_components(graph, directed=False)
    corners = verts[faces]
    area = np.linalg.norm(np.cross(corners[:, 1] - corners[:, 0],
                                   corners[:, 2] - corners[:, 0]), axis=1)
    groups = labels[faces[:, 0]]
    totals = np.bincount(groups, weights=area, minlength=count)
    keep = totals[groups] >= totals.max() * .002
    faces = faces[keep]
    ids, remap = np.unique(faces, return_inverse=True)
    verts = verts[ids]
    faces = remap.reshape(-1, 3).astype(np.int32)
    if len(faces) > limit:
        verts, faces = fast_simplification.simplify(
            verts, faces, target_count=limit, agg=6,
        )
    return verts.astype('f4'), faces.astype('i4'), {
        'removed_area_fraction': float(area[~keep].sum() / area.sum()),
        'retained_components': int((totals >= totals.max() * .002).sum()),
    }


def archived_soft_geometry(path, name, state):
    index = int(path.stem.rsplit('_', 1)[1])
    with np.load(path, allow_pickle=False) as data:
        occupied = np.unpackbits(data['prediction_packed'], bitorder='little').reshape((256,) * 3)
    grid = occupied.reshape(128, 2, 128, 2, 128, 2).mean((1, 3, 5), dtype=np.float32)
    grid = gaussian_filter(grid, .62)
    # Padding preserves closures if a training-domain border was reached.
    vertices, faces, _, _ = marching_cubes(np.pad(grid, 1), .5,
                                           gradient_direction='ascent', allow_degenerate=False)
    vertices = ((vertices - 1) * 2 + 1) / 256 - .5
    vertices = (vertices @ state['rotation'][index] + state['translation_normalized'][index]) @ state['orientation']
    return vertices.astype('f4'), faces


def frame(path, kind, limit, name, state):
    if kind == 'volume':
        verts, faces = archived_soft_geometry(path, name, state)
        verts, faces, details = compact(verts, faces, limit)
        return dict(vertices=verts, faces=faces), details
    with np.load(path, allow_pickle=False) as data:
        if kind == 'points':
            indices = data['indices']
            return dict(indices=indices, normals=data['normals'],
                        center=data['center'], side=data['side']), {
                'points': len(indices),
            }
        verts, faces, details = compact(data['vertices'], data['faces'], limit)
        if kind == 'raw':
            verts = (verts @ state['orientation']).astype('f4')
    return dict(vertices=verts, faces=faces), details


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('objects', nargs='*')
    parser.add_argument('--sample', action='store_true', help='Three frames per object.')
    args = parser.parse_args()
    with ZipFile(sys.stdout.buffer, 'w', ZIP_DEFLATED, compresslevel=1) as out:
        records = {}
        for name in args.objects or SOURCES:
            if name not in SOURCES:
                parser.error(f'Unknown object: {name}')
            folder, kind, basis = SOURCES[name]
            state = {}
            if kind == 'volume':
                directory = SOFT_DATA / name
                split = json.loads((directory / 'split.json').read_text())['records']
                times = {r['frame']: r['source_frame'] for r in split}
                files = sorted(folder.glob(f'shard_*/{name}_*.npz'),
                               key=lambda p: times[int(p.stem.rsplit('_', 1)[1])])
                with np.load(directory / 'rigid_coordinates.npz') as data:
                    state = {key: data[key] for key in ('rotation', 'translation_normalized')}
                    kp = data['keypoints_canonical'].reshape(-1, 3)
                gallery = Path('/workspace/worldstring-general-gallery30-20260926/geometry/softbody')
                metadata = gallery / name / 'metadata.json'
                if metadata.is_file():
                    state['orientation'] = np.asarray(json.loads(metadata.read_text())['display_orientation'])
                else:
                    _, _, basis_rows = np.linalg.svd(kp - kp.mean(0), full_matrices=False)
                    state['orientation'] = basis_rows.T
                    if np.linalg.det(state['orientation']) < 0:
                        state['orientation'][:, -1] *= -1
            else:
                glob = {'mesh': 'surface_*.npz', 'raw': 'raw_*.npz', 'points': 'frame_*.npz'}[kind]
                files = sorted(folder.glob(glob))
                if kind == 'raw':
                    state['orientation'] = np.asarray(json.loads((folder / 'provenance.json').read_text())[
                        'presentation_rotation_matrix'])
            if len(files) < 3:
                print(f'SKIP {name}: missing render inputs', file=sys.stderr, flush=True)
                continue
            # A single contiguous swing of the archived pose trajectories.
            if kind == 'points':
                start = 60 if name.startswith('smpl') else 0
                files = files[start:start + 60]
            count = 3 if args.sample else (min(len(files), 24) if kind == 'points'
                                           else min(len(files), 18))
            indices = np.rint(np.linspace(0, len(files) - 1, count)).astype(int)
            summary = []
            for index, source in enumerate(files[i] for i in indices):
                arrays, details = frame(source, kind, 18000 if name == 'allegro_hand_v3' else 6500,
                                        name, state)
                entry = f'{name}/{index:03d}.npz'
                buffer = io.BytesIO()
                np.savez(buffer, **arrays)
                out.writestr(entry, buffer.getvalue())
                summary.append(dict(source=source.name, entry=entry, **details))
            records[name] = dict(directory=str(folder), representation='points' if kind=='points' else 'mesh',
                                 input_kind=kind,
                                 coordinates=basis, frames=summary)
            print(f'{name}: {len(summary)} {kind} frames', file=sys.stderr, flush=True)
        out.writestr('sources.json', json.dumps(records, indent=2))


if __name__ == '__main__':
    main()
