"""Build the short cover loop or the original cover with fields and grasps."""

import argparse
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory


SITE = Path(__file__).resolve().parents[3]
HOME = SITE / 'assets/home'
COLUMNS = 10
ROWS = 5
TILE = (192, 140)
CLOSE = (704, 512)
WALL_WIDTH = COLUMNS * TILE[0]
WALL_HEIGHT = ROWS * TILE[1]
CLOSE_X = WALL_WIDTH + 304
ATLAS_WIDTH = CLOSE_X + CLOSE[0]
ATLAS_HEIGHT = 1444
FPS = 24
SOURCE_CUT_FRAME = 108
SOURCE_HOLD_FRAMES = 132
SOURCE_HOLD = SOURCE_HOLD_FRAMES / FPS
OPENING_PULLBACK_FRAMES = 90
OPENING_WALL_FRAMES = 3 * FPS
FFMPEG = ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y']


def build_short_loop(work, names):
    clips = [work / f'{name}{suffix}.mp4' for suffix in ('', '-cloud') for name in names]
    clips.extend(work / name for name in ('hero.mp4', 'hero-cloud.mp4'))
    inputs = [arg for clip in clips for arg in ('-stream_loop', '-1', '-threads', '1', '-i', str(clip))]
    slots = [f'{i % COLUMNS * TILE[0]}_{(i // COLUMNS + row) * TILE[1]}'
             for row in (0, ROWS) for i in range(len(names))]
    slots.extend((f'{WALL_WIDTH}_0', f'{WALL_WIDTH}_{WALL_HEIGHT}'))
    graph = (''.join(f'[{i}:v]' for i in range(len(clips)))
             + f"xstack=inputs={len(clips)}:layout={'|'.join(slots)}:fill=white,"
             f'trim=end_frame={OPENING_PULLBACK_FRAMES + OPENING_WALL_FRAMES},setpts=PTS-STARTPTS[atlas]')

    with TemporaryDirectory(dir=work) as path:
        temp = Path(path)
        video = temp / 'opening-white-motion.mp4'
        poster = temp / 'opening-white-motion-poster.jpg'
        still = temp / 'opening-white-still.jpg'
        subprocess.run([
            *FFMPEG, *inputs, '-filter_complex_threads', '4', '-filter_complex', graph,
            '-map', '[atlas]', '-an', '-c:v', 'libx264', '-threads', '6',
            '-preset', 'medium', '-crf', '22', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
            str(video),
        ], check=True)
        subprocess.run([
            *FFMPEG, '-ss', str(OPENING_PULLBACK_FRAMES / FPS), '-i', str(video),
            '-frames:v', '1', '-q:v', '2', str(poster),
        ], check=True)
        subprocess.run([
            *FFMPEG, '-i', str(work / 'hero.mp4'), '-frames:v', '1', '-q:v', '2', str(still),
        ], check=True)
        for file in (video, poster, still):
            file.replace(HOME / file.name)
            print(file.name, (HOME / file.name).stat().st_size)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('work', type=Path)
    parser.add_argument('--short-loop', action='store_true', help='Pack the white paired clips with three seconds of full-wall motion.')
    args = parser.parse_args()
    work = args.work
    names = json.loads((work / 'selection.json').read_text())['order']
    assert len(set(names)) == len(names) == COLUMNS * ROWS and names[22] == 'xhand_right'
    if args.short_loop:
        build_short_loop(work, names)
        return
    inputs = ['-threads', '2', '-i', str(HOME / 'zoo-collage.mp4')]
    for name in names:
        inputs += ['-stream_loop', '-1', '-threads', '1', '-i', str(work / f'{name}.mp4')]
    for name in names:
        inputs += ['-stream_loop', '1', '-threads', '1', '-i', str(work / f'{name}-cloud.mp4')]
    for filename in ('hero.mp4', 'hero-cloud.mp4'):
        inputs += ['-threads', '1', '-i', str(work / filename)]
    layout = '|'.join(f'{i % COLUMNS * TILE[0]}_{i // COLUMNS * TILE[1]}'
                      for i in range(len(names)))
    wall_inputs = ''.join(f'[{i + 1}:v]' for i in range(len(names)))
    cloud_inputs = ''.join(f'[{i + len(names) + 1}:v]' for i in range(len(names)))
    hero_index = 2 * len(names) + 1
    graph = (
        '[0:v]split[opening][pipeline];'
        f'[opening]trim=end_frame={SOURCE_CUT_FRAME},setpts=PTS-STARTPTS,'
        f'tpad=stop_mode=clone:stop={SOURCE_HOLD_FRAMES}[with_hold];'
        f'[pipeline]trim=start_frame={SOURCE_CUT_FRAME},setpts=PTS-STARTPTS[after_hold];'
        '[with_hold][after_hold]concat=n=2:v=1:a=0,'
        f'fps={FPS},pad={ATLAS_WIDTH}:{ATLAS_HEIGHT}:0:0:color=black,'
        f'drawbox=x=0:y=0:w={WALL_WIDTH}:h={WALL_HEIGHT}:t=fill:color=black,'
        f'drawbox=x={CLOSE_X}:y=0:w={CLOSE[0]}:h={CLOSE[1]}:t=fill:color=black[base];'
        f'{wall_inputs}xstack=inputs={len(names)}:layout={layout}[wall];'
        f"[base][wall]overlay=0:0:enable='between(t,0.66,{14.42 + SOURCE_HOLD:.2f})'[wall_atlas];"
        f'{cloud_inputs}xstack=inputs={len(names)}:layout={layout}[clouds];'
        # The lower atlas is needed for grasp replays only after the opening wall.
        f"[wall_atlas][clouds]overlay=0:{WALL_HEIGHT}:enable='between(t,1.875,4.625)':eof_action=pass[paired];"
        f'[paired][{hero_index}:v]overlay={CLOSE_X}:0:eof_action=pass[with_hero];'
        f"[with_hero][{hero_index + 1}:v]overlay={WALL_WIDTH}:{WALL_HEIGHT}:enable='gte(t,0.958)':eof_action=pass[atlas]"
    )
    with TemporaryDirectory(dir=work) as path:
        temp = Path(path)
        video = temp / 'opening-vivid-50.mp4'
        poster = temp / 'opening-vivid-50-poster.jpg'
        still = temp / 'opening-vivid-50-still.jpg'
        subprocess.run([
            *FFMPEG, *inputs, '-filter_complex_threads', '4', '-filter_complex', graph,
            '-map', '[atlas]', '-an', '-t', str(19.25 + SOURCE_HOLD),
            '-c:v', 'libx264', '-threads', '6',
            '-preset', 'fast', '-crf', '22', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
            str(video),
        ], check=True)
        subprocess.run([
            *FFMPEG, '-ss', '3.9', '-i', str(video), '-frames:v', '1', '-q:v', '3',
            str(poster),
        ], check=True)
        subprocess.run([
            *FFMPEG, '-i', str(work / 'hero.mp4'), '-frames:v', '1', '-q:v', '3',
            str(still),
        ], check=True)
        for file in (video, poster, still):
            file.replace(HOME / file.name)
            print(file.name, (HOME / file.name).stat().st_size)


if __name__ == '__main__':
    main()
