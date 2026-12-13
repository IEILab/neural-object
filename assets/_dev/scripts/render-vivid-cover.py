"""Render new cover art from retained WorldString surfaces and boundary points."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import gzip
import io
import json
import math
from pathlib import Path
import struct
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from scipy.ndimage import binary_closing, binary_fill_holes, gaussian_filter, label, maximum_filter
from skimage.measure import marching_cubes


SITE = Path(__file__).resolve().parents[3]
DEV = Path(__file__).resolve().parent
FPS = 24
TILE = (192, 140)
CLOSE = (704, 512)
POSES = SITE / 'assets/lab/poses'
Z_UP = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]])


@dataclass(frozen=True)
class Look:
    title: str
    color: str
    yaw: float = 25
    pitch: float = 20
    roll: float = 0


LOOKS = {
    'allegro_hand_v3': Look('Allegro', '42f5db', 17, 22, -20),
    'xhand_right': Look('XHand', '42f5db', 45, 22, -20),
    'cabinet': Look('Cabinet', 'ffaf50', -38, 22),
    'faucet': Look('Faucet', '39d9f7', -38, 18),
    'pliers': Look('Pliers', 'c9fa5f', 26, 52, -20),
    'toilet': Look('Toilet', 'b483fa', 28, 21),
    'clamp': Look('Clamp', 'ffc55f', 30, 24),
    'microwave': Look('Microwave', '58b0fb', 25, 19),
    'tripod': Look('Tripod', 'e69ef5', 32, 17),
    'franka_panda': Look('Franka', 'ff9767', 35, 16),
    'rubikscube': Look('Cube puzzle', '78cfef', 32, 24),
    'anymal_c': Look('ANYmal', 'eda0f3', 35, 18),
    'globe': Look('Globe', '75a9ff', 22, 16, 90),
    'partnet_lamp_16208': Look('Lamp', 'fce36a', 20, 16, 90),
    'partnet_oven_7187': Look('Oven', 'ff6fac', -25, 20),
    'partnet_dishwasher_11622': Look('Dishwasher', '79cef6', 25, 20),
    'aloha': Look('ALOHA robot', 'f99c76', 32, 17),
    'book': Look('Book', 'cca9fa', -25, 36),
    'cardboardbox': Look('Cardboard box', 'ffc780', 28, 31),
    'kinova_gen3': Look('Kinova arm', '56d8ea', 28, 18),
    'laptop': Look('Laptop', 'd8a2ff', 29, 28),
    'partnet_door_8997': Look('Door', '58dab9', -33, 16),
    'partnet_switch_100935': Look('Switch', 'fc90aa', 21, 21),
    'partnet_toilet_102676': Look('Articulated toilet', 'aeafff', 26, 21),
    'shadow_dexee': Look('Shadow Dexterous Hand', 'e4aee5', -18, 27, -18),
    'spot_with_arm': Look('Spot robot', 'f3b14f', 29, 17),
    'treasurebox': Look('Chest', '62d5cf', -28, 25),
    'unitree_go2': Look('Go2 robot', '84a2fb', 25, 22),
    'unitree_h1': Look('H1 robot', 'c7e868', 23, 16),
    'ikea': Look('Writing desk', 'da8ce9', -30, 31),
    'partnet_refrigerator_10036': Look('Refrigerator', '66c7ff', 24, 16),
    'foldingrule': Look('Folding ruler', '69edd7', 28, 40),
    'partnet_storagefurniture_46403': Look('Storage cabinet', 'eda16a', 28, 23),
    'partnet_window_103051': Look('Window', 'b6e875', 25, 24),
    'smal_equidae': Look('Horse', 'ff944f', 15, 12),
    'smal_felidae': Look('Cat', 'dd7cff', -22, 13),
    'smal_canidae': Look('Wolf', 'c7f970', 20, 13),
    'smal_bovidae': Look('Bovid', 'deb5ff', -14, 13),
    'smal_hippopotamidae': Look('Hippo', 'f986bd', 20, 13),
    'smpl_female': Look('Human', '54def8', 12, 10),
    'smpl_male': Look('Human', 'ffba7c', 14, 10),
    '164-sheep': Look('Sheep plush', 'd69dff', 30, 22),
    '045-cat': Look('Cat plush', 'ff69ac', 26, 22),
    '043-dog': Look('Dog plush', '80b9ff', 24, 20),
    '051-cube': Look('Soft cube', 'eab2ff', 31, 24),
    '095-watermelon': Look('Watermelon', 'a9f36c', 13, 20),
    '096-octopus': Look('Octopus plush', 'f267ca', 30, 25),
    '121-croissant-plush': Look('Croissant plush', 'ffbd61', 29, 33),
    '081-stripe-rope': Look('Soft rope', '59edce', 16, 51),
    '056-makeup-sponge': Look('Sponge', 'ff9bb5', 22, 20),
    '049-ball': Look('Soft ball', '6da7ff', 19, 26),
    '097-pillow': Look('Pillow', 'ff93ab', 22, 38),
    '188-foam-roll-small': Look('Foam roll', '7beacb', 30, 33),
    '008-pink-cloth': Look('Pink cloth', 'f789d2', 25, 53),
    '001-rope': Look('Rope', '72bee9', 20, 49),
    '009-yellow-cloth': Look('Yellow cloth', 'f7d76b', -28, 47),
    '010-orange-cloth': Look('Orange cloth', 'f9a773', 27, 43),
    '011-green-cloth': Look('Green cloth', '97e3ae', 20, 43),
    '023-cleaning-cloth': Look('Cleaning cloth', '67dfdc', 30, 46),
    '024-glass-cleaner-cloth': Look('Glass cleaning cloth', 'a996fe', 32, 42),
    '044-doll': Look('Doll', 'f08ab8', -22, 21),
    '050-boxing': Look('Punching ball', '86c5ff', 31, 25),
    '057-kitchen-sponge': Look('Kitchen sponge', 'bef37c', 26, 32),
    '092-squirrel': Look('Squirrel plush', 'ffbd83', 26, 29),
    '100-puppet': Look('Puppet', 'db9bfc', 20, 28),
    '120-bread-plush': Look('Bread plush', 'fdc96f', 21, 28),
    '125-rabbit': Look('Rabbit plush', '91dbc8', 32, 23),
    '128-stress-cube': Look('Stress cube', 'ff83a5', 29, 29),
    '163-bear': Look('Bear plush', 'ff9c7f', 30, 23),
    '168-cat-big': Look('Large cat plush', '7de0c9', 25, 24),
    '171-penguin': Look('Penguin plush', '83baff', 23, 23),
}


@dataclass
class Frame:
    vertices: np.ndarray
    normals: np.ndarray
    faces: np.ndarray | None = None
    voxel_size: float | None = None


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def camera(yaw, pitch, roll):
    x, y, r = np.deg2rad([yaw, pitch, roll])
    back = np.array([np.sin(x) * np.cos(y), np.sin(y), np.cos(x) * np.cos(y)])
    right = unit(np.cross([0, 1, 0], back))
    up = np.cross(back, right)
    return np.stack([right * np.cos(r) + up * np.sin(r),
                     up * np.cos(r) - right * np.sin(r), -back], axis=1).astype('f4')


def mesh(vertices, faces):
    faces = faces.astype('i4')
    verts = vertices.astype('f4')
    a, b, c = verts[faces].transpose(1, 0, 2)
    n = np.cross(b - a, c - a)
    if np.sum(a * n) < 0:
        n = -n
    normals = np.zeros_like(verts)
    for corner in faces.T:
        np.add.at(normals, corner, n)
    return Frame(verts, unit(normals), faces)


def points(data, coordinates):
    indices = data['indices'].astype('i4')
    lo = indices.min(0)
    ijk = tuple((indices - lo).T)
    occupied = np.zeros(tuple(indices.max(0) - lo + 1), dtype=np.bool_)
    occupied[ijk] = True
    groups, count = label(occupied, np.ones((3, 3, 3), dtype=np.bool_))
    ids = groups[ijk]
    size = np.bincount(ids, minlength=count + 1)
    keep = size[ids] >= max(9, size.max() * .004)
    matrix = Z_UP if coordinates == 'z-up' else np.eye(3)
    verts = ((indices[keep] + .5) / 256 - .5) * data['side'] + data['center']
    normals = data['normals'][keep]
    return Frame((verts @ matrix).astype('f4'), unit(normals @ matrix).astype('f4'),
                 voxel_size=float(data['side']) / 256)


def boundary_mesh(frame):
    """Build a display surface from the cached occupancy boundary."""
    origin = frame.vertices.min(axis=0)
    step = frame.voxel_size * 2
    xyz = np.rint((frame.vertices - origin) / (step / 2)).astype('i4') // 2 + 3
    voxels = np.zeros(tuple(xyz.max(axis=0) + 4), dtype=bool)
    voxels[tuple(xyz.T)] = True
    closed = binary_fill_holes(voxels | binary_closing(voxels))
    smooth = gaussian_filter(closed.astype('f4'), .60)
    verts, faces, _, _ = marching_cubes(smooth, .40, gradient_direction='ascent',
                                       allow_degenerate=False)
    return mesh((verts - 2.75) * step + origin, faces)


def sample_cloud(frame, count):
    rng = np.random.default_rng(9120)
    if frame.faces is None:
        selected = rng.choice(len(frame.vertices), min(count, len(frame.vertices)), replace=False)
        return Frame(frame.vertices[selected], frame.normals[selected])
    corners = frame.vertices[frame.faces]
    areas = np.linalg.norm(np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]), axis=1)
    selected = frame.faces[rng.choice(len(areas), count, p=areas / areas.sum())]
    a, b = rng.random((2, count), dtype='f4')
    sqrt_a = np.sqrt(a)
    weights = np.stack([1 - sqrt_a, sqrt_a * (1 - b), sqrt_a * b], axis=1)[..., None]
    vertices = (frame.vertices[selected] * weights).sum(axis=1)
    normals = unit((frame.normals[selected] * weights).sum(axis=1))
    return Frame(vertices, normals)


def load_remote(work, items):
    for file in sorted(work.glob('*.zip')):
        with ZipFile(file) as archive:
            sources = json.loads(archive.read('sources.json'))
            for name, source in sources.items():
                if name not in items:
                    continue
                frames = []
                for entry in source['frames']:
                    with np.load(io.BytesIO(archive.read(entry['entry']))) as data:
                        frames.append(mesh(data['vertices'], data['faces'])
                                      if source['representation'] == 'mesh'
                                      else points(data, source['coordinates']))
                yield name, frames, source


def load_atlas(name):
    info = json.loads((POSES / f'{name}.json').read_text())
    data = gzip.decompress((POSES / info['geometry']).read_bytes())
    magic, version, count, _ = struct.unpack_from('<4sIII', data)
    assert magic == b'AWPS' and version == 1 and count == len(info['states'])
    offsets = np.frombuffer(data, '<u4', count + 1, 16)
    start = 16 + offsets.nbytes
    axes = info['axes']
    main = 1 if name in ('cabinet', 'toilet') else 0
    steady = [int(np.argmin(np.abs(np.asarray(a) - info['default_state'][joint])))
              for a, joint in zip(axes, info['joints'])]
    frames, chosen = [], []
    for state in range(len(axes[main])):
        steady[main] = state
        i = np.ravel_multi_index(steady, tuple(map(len, axes)))
        at = start + int(offsets[i])
        nv, nf = struct.unpack_from('<II', data, at)
        v = np.frombuffer(data, '<f4', nv * 3, at + 8).reshape(-1, 3)
        f = np.frombuffer(data, '<u4', nf * 3, at + 8 + v.nbytes).reshape(-1, 3)
        frames.append(mesh(v @ Z_UP, f))
        chosen.append(int(i))
    return name, frames, dict(atlas=f'assets/lab/poses/{name}.json', indices=chosen,
                              representation='mesh', processing=info['display_processing'])


def rgb(hex_color):
    return np.array([int(hex_color[i:i + 2], 16) for i in (0, 2, 4)], 'f4') / 255


def backdrop(size, accent, hero):
    w, h = size
    x, y = np.meshgrid(np.linspace(-1, 1, w), np.linspace(1, -1, h))
    glow = np.exp(-((x + .21) ** 2 * 2 + (y - .19) ** 2 * 2.4))
    fill = np.exp(-((x - .55) ** 2 * 3 + (y + .36) ** 2 * 4))
    ink = np.array([7, 10, 24]) / 255
    color = (ink + (accent * .145 + np.array([.013, .013, .038])) * glow[..., None]
             + np.array([.050, .013, .105]) * fill[..., None])
    stage = np.exp(-((x - .04) ** 2 * 3.4 + (y + .71) ** 2 * 29))
    color += stage[..., None] * accent * (.065 if hero else .036)
    return Image.fromarray(np.clip(color * 255, 0, 255).astype('u1')).convert('RGBA')


def light(p, n, accent):
    key = unit(np.array([-.55, .67, -.68]))
    bounce = unit(np.array([.78, -.20, -.55]))
    rim_dir = unit(np.array([.82, .62, .52]))
    facing = np.clip(-n[:, 2], 0, 1)
    lambert = np.clip(n @ key, 0, 1)
    fill = np.clip(n @ bounce, 0, 1)
    rim = (1 - facing) ** 1.8 * (.50 + .50 * np.clip(n @ rim_dir, 0, 1))
    spec = np.clip(n @ unit(key + [0, 0, -1]), 0, 1) ** 28
    band = np.clip((p[:, 0] - .3 * p[:, 1] - .18) * .9, 0, 1)
    violet = np.array([.54, .23, 1.])
    hue = accent * (1 - band[:, None] * .23) + violet * (band[:, None] * .23)
    base = hue * (.27 + .72 * lambert[:, None] + .16 * fill[:, None])
    base += rim[:, None] * np.array([.34, .48, .85]) * .54
    base += spec[:, None] * np.array([.82, .91, 1.]) * .42
    return np.clip(base, 0, 1).astype('f4')


class Scene:
    def __init__(self, name, frames, size, raster, temp, *, display_frames=None, cloud=False, white=False):
        self.look = LOOKS[name]
        self.frames = frames if display_frames is None else display_frames
        self.cloud = cloud
        self.w, self.h = size
        self.raster = raster
        self.temp = temp
        self.hero = self.w > 600
        self.white = white
        self.bg = Image.new('RGBA', size, 'white') if white else backdrop(size, rgb(self.look.color), self.hero)
        basis = camera(self.look.yaw, self.look.pitch, self.look.roll)
        all_points = np.concatenate([f.vertices for f in frames])
        project = all_points @ basis
        low, high = np.quantile(project, [.0008, .9992], axis=0)
        self.center = (low + high) * .5 @ basis.T
        self.scale = min(self.w * .81 / (high[0] - low[0]), self.h * .82 / (high[1] - low[1]))
        self.radius = max(np.ptp(project, axis=0).max(), 1e-8)
        self.accent = rgb(self.look.color)

    def draw(self, index, orbit=0):
        frame = self.frames[index]
        basis = camera(self.look.yaw + orbit, self.look.pitch, self.look.roll)
        p = (frame.vertices - self.center) @ basis
        n = frame.normals @ basis
        colors = light(p / self.radius, n, self.accent)
        sampling = 2
        w, h = self.w * sampling, self.h * sampling
        projected = p.copy()
        projected[:, 0] = (self.w * .50 + p[:, 0] * self.scale) * sampling
        projected[:, 1] = (self.h * .465 - p[:, 1] * self.scale) * sampling
        if frame.faces is None:
            if self.cloud:
                colors = (colors * .68 + self.accent * .20) if self.white else (
                    np.clip(colors * .72 + self.accent * .42 + .075, 0, 1))
            z = np.argsort(-projected[:, 2])
            px, py = projected[z, :2].T.astype(int)
            good = (px >= 0) & (px < w) & (py >= 0) & (py < h)
            owners = np.full(w * h, -1, dtype='i4')
            np.maximum.at(owners, py[good] * w + px[good], np.flatnonzero(good))
            radius = 1 if self.cloud and not self.hero else 2
            yy, xx = np.ogrid[-radius:radius + 1, -radius:radius + 1]
            ids = maximum_filter(owners.reshape(h, w), footprint=xx * xx + yy * yy <= radius ** 2)
            mask = ids >= 0
            rgba = np.zeros((h, w, 4), dtype='u1')
            rgba[mask, :3] = (colors[z[ids[mask]]] * 255).astype('u1')
            rgba[mask, 3] = 255
            surface = Image.fromarray(rgba)
        else:
            triangles = np.concatenate([projected[frame.faces], colors[frame.faces]], axis=-1)
            raw, output = self.temp / 'triangles.bin', self.temp / 'surface.raw'
            with raw.open('wb') as stream:
                stream.write(struct.pack('<iii', w, h, len(triangles)))
                stream.write(triangles.astype('<f4').tobytes())
            subprocess.run([self.raster, raw, output], check=True)
            surface = Image.frombytes('RGBA', (w, h), output.read_bytes())
        surface = surface.resize((self.w, self.h), Image.Resampling.LANCZOS)
        bounds = surface.getbbox()
        if not bounds:
            raise ValueError(f'Empty frame for {self.look.title}')
        holder = self.bg.copy()
        if not self.white:
            shade = Image.new('L', holder.size)
            left, _, right, bottom = bounds
            shadow_y = min(self.h * .94, bottom + self.h * .035)
            ImageDraw.Draw(shade).ellipse((left, shadow_y - self.h * .029,
                                           right, shadow_y + self.h * .029), fill=105)
            holder.paste((0, 0, 5, 255), (0, 0), shade.filter(ImageFilter.GaussianBlur(self.h * .025)))
        holder.alpha_composite(surface)
        return holder.convert('RGB')


def render_clip(name, frames, size, length, file, raster, phase=0, *, display_frames=None,
                cloud=False, white=False):
    with TemporaryDirectory() as folder:
        scene = Scene(name, frames, size, raster, Path(folder), display_frames=display_frames,
                      cloud=cloud, white=white)
        command = ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y',
                   '-f', 'rawvideo', '-pixel_format', 'rgb24', '-video_size',
                   f'{size[0]}x{size[1]}', '-framerate', str(FPS), '-i', '-',
                   '-an', '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast',
                   '-crf', '17', '-pix_fmt', 'yuv420p', str(file)]
        frame_count = round(length * FPS)
        poses = [scene.draw(i).tobytes() for i in range(len(frames))] if name == 'xhand_right' else []
        with subprocess.Popen(command, stdin=subprocess.PIPE) as ffmpeg:
            for number in range(frame_count):
                if poses:
                    # Show two rounds of fixed-camera pose cuts per clip.
                    frame = (number * 2 * len(poses) // frame_count) % len(poses)
                    pixels = poses[frame]
                else:
                    angle = 2 * math.pi * (number / (3.5 * FPS) + phase)
                    amount = .5 - .5 * math.cos(angle)
                    frame = round(amount * (len(frames) - 1))
                    pixels = scene.draw(frame, orbit=8 * math.sin(angle)).tobytes()
                ffmpeg.stdin.write(pixels)
            ffmpeg.stdin.close()
            if ffmpeg.wait():
                raise RuntimeError(f'Encoding failed: {name}')
    print(f'Rendered {file.name}', flush=True)


def contact_sheet(items, path, raster):
    cols, w, h = 4, 480, 192
    sheet = Image.new('RGB', (cols * w, math.ceil(len(items) / cols) * h), '#0d1020')
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 14)
    with TemporaryDirectory() as folder:
        for i, (name, frames, _) in enumerate(items):
            x, y = i % cols * w, i // cols * h
            scene = Scene(name, frames, (160, 150), raster, Path(folder))
            for j, k in enumerate((0, len(frames) // 2, len(frames) - 1)):
                sheet.paste(scene.draw(k), (x + j * 160, y + 25))
            draw.text((x + 8, y + 6), LOOKS[name].title + f'  /  {name}', fill='#e3eaff', font=font)
    sheet.save(path, quality=88)


def render_pair(name, frames, work, raster, phase, white=False):
    clouds = [sample_cloud(frame, 2300) for frame in frames]
    render_clip(name, frames, TILE, 3.5, work / f'{name}-cloud.mp4', raster, phase,
                display_frames=clouds, cloud=True, white=white)
    if white or frames[0].faces is None:
        surfaces = [boundary_mesh(frame) for frame in frames] if frames[0].faces is None else frames
        render_clip(name, frames, TILE, 3.5, work / f'{name}.mp4', raster, phase,
                    display_frames=surfaces, white=white)
    if name == 'xhand_right':
        clouds = [sample_cloud(frame, 12000) for frame in frames]
        render_clip(name, frames, CLOSE, 3.5, work / 'hero-cloud.mp4', raster,
                    display_frames=clouds, cloud=True, white=white)
        if white:
            render_clip(name, frames, CLOSE, 3.5, work / 'hero.mp4', raster, white=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('work', type=Path)
    parser.add_argument('objects', nargs='*')
    parser.add_argument('--sheet', action='store_true')
    parser.add_argument('--hero', action='store_true')
    parser.add_argument('--pairs', action='store_true', help='Render against the saved wall order.')
    parser.add_argument('--white', action='store_true', help='Render both views of each pair on pure white.')
    args = parser.parse_args()
    if args.white and (not args.pairs or args.sheet):
        parser.error('--white requires --pairs')
    work = args.work.resolve()
    order = json.loads((work / 'selection.json').read_text())['order'] if args.pairs else []
    candidates = set(args.objects or order or LOOKS)
    raster = work / 'rasterize'
    if not raster.exists():
        subprocess.run(['c++', '-O3', '-std=c++17', DEV / 'rasterize-library50.cpp', '-o', raster], check=True)
    items = {name: (name, frames, source) for name, frames, source in load_remote(work, candidates)}
    for name in candidates & {'cabinet', 'faucet', 'pliers', 'toilet'}:
        items[name] = load_atlas(name)
    names = args.objects or order or [name for name in LOOKS if name in items]
    ordered = [items[name] for name in names]
    if args.sheet:
        for offset in range(0, len(ordered), 16):
            contact_sheet(ordered[offset:offset + 16], work / f'candidates-{offset // 16 + 1}.jpg', raster)
    elif args.pairs:
        with ThreadPoolExecutor(max_workers=4) as pool:
            jobs = [
                pool.submit(render_pair, name, frames, work, raster,
                            0 if name in {'pliers', 'xhand_right'} else (order.index(name) % 5) * .11,
                            args.white)
                for name, frames, _ in ordered
            ]
            for job in jobs:
                job.result()
    else:
        with ThreadPoolExecutor(max_workers=4) as pool:
            jobs = [pool.submit(render_clip, name, frames, TILE, 3.5,
                                work / f'{name}.mp4', raster, 0 if name in {'pliers', 'xhand_right'} else
                                (index % 5) * .11)
                    for index, (name, frames, _) in enumerate(ordered)]
            if args.hero:
                name = 'xhand_right'
                jobs.append(pool.submit(render_clip, name, items[name][1], CLOSE, 3.5,
                                        work / 'hero.mp4', raster))
            for job in jobs:
                job.result()
        (work / 'selection.json').write_text(json.dumps(dict(
            order=names, frames={name: source for name, _, source in ordered},
        ), indent=2))


if __name__ == '__main__':
    main()
