"""Geometry and native FK for the web replay diagnostics, in metres."""
import json
import runpy
from functools import lru_cache
from pathlib import Path

import numpy as np
from scipy.spatial import ConvexHull
from scipy.spatial.transform import Rotation
from scipy.ndimage import map_coordinates
import trimesh

LAB = Path(__file__).resolve().parents[2] / 'lab'
OBJECTS = ('mug', 'duck', 'dumbbell', 'bottle', 'apple')
HANDS = ('xhand', 'sharpa')


def read(path):
    return json.loads(path.read_text())


@lru_cache
def replay(hand, obj):
    return read(LAB / 'grasp' / f'{hand}-{obj}.json')


def rotation(q):
    return Rotation.from_quat(q, scalar_first=True).as_matrix()


def vector3(x):
    return np.asarray(x, dtype=np.float64).reshape(-1, 3)


class Rig:
    def __init__(self, name):
        self.data = read(LAB / 'rigs' / f'{name}.json')
        bodies = self.data['bodies']
        self.joints = self.data['joints']
        self.landmarks = [(0, np.zeros(3))]
        self.names = ['wrist']
        self.edges = []
        body_rows = {0: 0}
        for j in self.joints:
            i = j['body']
            parent = bodies[i]['parent']
            while parent not in body_rows:
                parent = bodies[parent]['parent']
            self.edges.append([body_rows[parent], len(self.names)])
            body_rows[i] = len(self.names)
            self.landmarks.append((i, np.asarray(j['pivot'])))
            self.names.append(j['name'].removeprefix('right_right_hand_').removeprefix('right_'))
        self.tips = []
        for i, b in enumerate(bodies):
            offsets = [s['pos'] for s in b.get('sites', []) if s['name'].endswith('fingertip')]
            if b['name'].endswith('_tip'):
                offsets = [[0, 0, 0]]
            for offset in offsets:
                parent = i
                while parent not in body_rows:
                    parent = bodies[parent]['parent']
                self.edges.append([body_rows[parent], len(self.names)])
                self.tips.append(len(self.names))
                self.names.append(b['name'].replace('right_right_hand_', '').replace('right_', '').replace('_DP', '_tip'))
                self.landmarks.append((i, np.asarray(offset)))
        assert len(self.tips) == 5

    def pose(self, q):
        rot, pos = [], []
        for b in self.data['bodies']:
            r, t = rotation(b['quat']), np.asarray(b['pos'])
            j = b.get('joint')
            if j is not None:
                joint = self.joints[j]
                turn = Rotation.from_rotvec(np.array(joint['axis'])*np.clip(q[j], *joint['range'])).as_matrix()
                pivot = np.asarray(joint['pivot'])
                t = t + r @ (pivot-turn @ pivot)
                r = r @ turn
            parent = b['parent']
            if parent >= 0:
                t, r = pos[parent] + rot[parent] @ t, rot[parent] @ r
            rot.append(r)
            pos.append(t)
        points = np.array([pos[b] + rot[b] @ offset for b, offset in self.landmarks])
        return np.array(rot), np.array(pos), points

    def camera(self):
        _, _, points = self.pose(np.zeros(len(self.joints)))
        thumb, index, middle, _, little = points[self.tips]
        up = middle - points[0]
        up /= np.linalg.norm(up)
        right = little - index
        right -= up * (up @ right)
        right /= np.linalg.norm(right)
        return [right.tolist(), (-up).tolist()]


class Link:
    """Convex visual link proxy. Pre-tabulate distances to its supporting planes."""
    def __init__(self, vertices, rng):
        hull = ConvexHull(vertices)
        mesh = trimesh.Trimesh(vertices, hull.simplices, process=False)
        self.surface = trimesh.sample.sample_surface(mesh, 750, seed=rng)[0]
        low, high = vertices.min(0), vertices.max(0)
        self.pitch = max(high-low)/36
        self.low = low-self.pitch*2
        axes = [np.arange(a, b+3*self.pitch, self.pitch) for a,b in zip(self.low, high)]
        query = np.stack(np.meshgrid(*axes, indexing='ij'), -1)
        planes = np.unique(hull.equations.round(7), axis=0).astype('f')
        distance = [np.max(chunk @ planes[:,:3].T+planes[:,3], axis=1)
                    for chunk in np.array_split(query.reshape(-1,3).astype('f'), 24)]
        self.grid = np.concatenate(distance).reshape(query.shape[:-1])
        self.high = self.low + (np.array(self.grid.shape)-1)*self.pitch

    def distance(self, points):
        clipped = np.clip(points, self.low, self.high)
        local = map_coordinates(self.grid, ((clipped-self.low)/self.pitch).T,
                                order=1, mode='nearest', prefilter=False)
        return local + np.linalg.norm(points-clipped, axis=1)


def hand_samples(name, rng):
    rig = Rig(name)
    links = []
    for i, body in enumerate(rig.data['bodies']):
        for g in body['geoms']:
            verts = vector3(g['vertices']) @ rotation(g['quat']).T + g['pos']
            if len(verts) > 3 and np.linalg.matrix_rank(verts-verts[0]) == 3:
                links.append((i, Link(verts, rng)))
    poses = []
    for obj in OBJECTS:
        rec = replay(name, obj)
        assert rec['jointNames'] == [j['name'] for j in rig.joints]
        active = [f for f in rec['frames'] if f[len(rig.joints)+11] < 2]
        poses.extend(np.asarray(active)[np.linspace(0,len(active)-1,19,dtype=int),1:1+len(rig.joints)])
    surfaces, distances, keypoints = [], [], []
    for q in poses:
        rots, positions, kp = rig.pose(q)
        samples = np.concatenate([link.surface @ rots[b].T+positions[b] for b,link in links])
        points = samples[rng.integers(len(samples),size=5000)].copy()
        points += rng.normal(size=points.shape)*rng.choice([.0015,.005,.016],size=(len(points),1))
        low, high = samples.min(0), samples.max(0)
        points = np.vstack([points, rng.uniform(low-.025,high+.025,(1000,3))])
        sdf = np.minimum.reduce([link.distance((points-positions[b]) @ rots[b]) for b,link in links])
        surfaces.append(points)
        distances.append(sdf)
        keypoints.append(kp)
    return np.array(surfaces), np.array(distances), np.array(keypoints)


def object_samples(name, rng):
    parts = replay('xhand', name)['parts']
    assert parts == replay('sharpa',name)['parts']
    meshes = []
    for p in parts:
        kind, size = p['type'], p['size']
        if kind == 'box':
            mesh = trimesh.creation.box(2*np.array(size))
        elif kind == 'cylinder':
            mesh = trimesh.creation.cylinder(size[0],2*size[1],sections=40)
        elif kind == 'capsule':
            mesh = trimesh.creation.capsule(radius=size[0],height=2*size[1])
        elif kind == 'mesh':
            mesh = trimesh.Trimesh(vector3(p['vertices']), np.asarray(p['faces']).reshape(-1,3), process=False)
        else:
            mesh = trimesh.creation.icosphere(subdivisions=3)
            mesh.vertices *= size
        mesh.vertices = mesh.vertices @ rotation(p['quat']).T + p['pos']
        meshes.append(mesh)
    samples = trimesh.sample.sample_surface(trimesh.util.concatenate(meshes), 44000, seed=rng)[0]
    low, high = samples.min(0), samples.max(0)
    oracle = runpy.run_path(str(Path(__file__).with_name('build-grasp-replays.py')))['sdf']
    labels = lambda x: np.concatenate([oracle(chunk,parts) for chunk in np.array_split(x,max(1,len(x)//350))])
    # Exclude sampled faces buried inside overlapping collision parts.
    samples = samples[abs(labels(samples)) < .001]
    points = samples[rng.integers(len(samples),size=65000)]
    points += rng.normal(size=points.shape)*rng.choice([.001,.004,.012],size=(len(points),1))
    points = np.vstack([points, rng.uniform(low-.025, high+.025,(20000,3))])
    center = (low+high)/2
    return points[None], labels(points)[None], center[None,None], samples
