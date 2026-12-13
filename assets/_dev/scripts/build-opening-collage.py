"""Build the cover atlas from the Zoo videos and rendered workbench clips."""

import argparse
import json
import subprocess
from collections import defaultdict
from pathlib import Path
from tempfile import TemporaryDirectory


SITE = Path(__file__).resolve().parents[3]
OUTPUT = SITE / 'assets/home'
TILE_WIDTH, TILE_HEIGHT, COLUMNS = 192, 140, 10
ZOO_WIDTH, ZOO_HEIGHT = COLUMNS * TILE_WIDTH, 5 * TILE_HEIGHT
FIELD_WIDTH, FIELD_HEIGHT = 304, 216
REPLAY_WIDTH, REPLAY_HEIGHT = 288, 176
FOCUS_WIDTH, FOCUS_HEIGHT = 1216, 744
ATLAS_FPS = 24
MATRIX_START_FRAME = 232
MATRIX_FRAMES = 4 * ATLAS_FPS
PUSH_IN_FRAMES = 18
FINAL_HOLD_FRAMES = 20
LOOP_DURATION = (MATRIX_START_FRAME + 2 * MATRIX_FRAMES + PUSH_IN_FRAMES + FINAL_HOLD_FRAMES) / ATLAS_FPS
SUBTLE_MOTION = {'ikea', 'partnet_switch_100935', 'partnet_toilet_102676'}
ALLEGRO_TILE = 14
HANDS = ('xhand', 'allegro', 'sharpa')
OBJECTS = ('mug', 'dumbbell', 'duck', 'bottle', 'apple')
FIELDS = ('occupancy', 'sdf', 'normal')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('clips', type=Path, help='Directory from render-opening-media.mjs')
    clips = parser.parse_args().clips
    catalog = json.loads((SITE / 'assets/demos/catalog.json').read_text())
    families = defaultdict(list)
    for obj in catalog:
        families[obj['family']].append(obj)
    # Interleave the three families in the same proportions as the Object Zoo.
    ranked = [
        ((index + 0.5) / len(family), obj)
        for family in families.values()
        for index, obj in enumerate(family)
    ]
    ordered = [obj for _, obj in sorted(ranked, key=lambda entry: entry[0])]
    if len(ordered) != 50 or not all(obj['animated'] for obj in ordered):
        raise ValueError('Expected 50 animated Zoo objects')
    if ordered[ALLEGRO_TILE]['id'] != 'allegro_hand_v3':
        raise ValueError('The cover camera expects Allegro at index 14')

    inputs, filters, cells, coordinates = [], [], [], []
    for index, obj in enumerate(ordered):
        inputs.extend(['-stream_loop', '-1', '-threads', '1', '-i', str(SITE / obj['src'])])
        cell = f'tile{index}'
        x, y = 'iw*0.37', 'ih*0.17'
        if obj['id'] in SUBTLE_MOTION:
            # A gentle pan for objects whose right-hand reconstruction barely changes.
            x = 'iw*(0.355+0.025*cos(2*PI*t/5))'
            y = 'ih*(0.147+0.023*sin(2*PI*t/5))'
        cropped = f'[{index}:v]crop=iw*0.62:ih*0.81:{x}:{y},fps={ATLAS_FPS},'
        if index == ALLEGRO_TILE:
            filters.append(f'{cropped}split=2[allegro_tile][allegro_close]')
            filters.append('[allegro_close]trim=duration=3.5,scale=512:372,setsar=1,'
                           'tpad=stop_mode=clone:stop_duration=16[close]')
            cropped = '[allegro_tile]'
        filters.append(f'{cropped}scale={TILE_WIDTH}:{TILE_HEIGHT},setsar=1[{cell}]')
        cells.append(f'[{cell}]')
        coordinates.append(f'{index % COLUMNS * TILE_WIDTH}_{index // COLUMNS * TILE_HEIGHT}')
    cells.append('[close]')
    coordinates.append(f'{ZOO_WIDTH + FIELD_WIDTH}_0')
    padding = f'tpad=start_mode=clone:start={MATRIX_START_FRAME}:stop_mode=clone:stop_duration=6'
    for row, hand in enumerate(HANDS):
        for column, obj in enumerate(OBJECTS):
            index = len(ordered) + row * len(OBJECTS) + column
            inputs.extend(['-threads', '1', '-i', str(clips / f'{hand}-{obj}.mp4')])
            # The rendered clips already run at twice the saved trajectory speed.
            source = f'[{index}:v]setsar=1,'
            if hand == 'allegro' and obj == 'duck':
                # Play the full clip in the matrix, hold its last frame during the push,
                # and restart on the first frame of the settled close-up.
                filters.append(f'{source}split=3[grasp_small][grasp_push][grasp_restart]')
                filters.append(f'[grasp_push]trim=end_frame={MATRIX_FRAMES},setpts=PTS-STARTPTS,'
                               f'tpad=stop_mode=clone:stop={PUSH_IN_FRAMES}[push]')
                filters.append('[grasp_restart]setpts=PTS-STARTPTS[restart]')
                filters.append(f'[push][restart]concat=n=2:v=1:a=0,fps={ATLAS_FPS},{padding},'
                               f'scale={FOCUS_WIDTH}:{FOCUS_HEIGHT}[focus]')
                cells.append('[focus]')
                coordinates.append(f'{len(OBJECTS) * REPLAY_WIDTH}_{ZOO_HEIGHT}')
                source = '[grasp_small]'
            filters.append(f'{source}{padding},scale={REPLAY_WIDTH}:{REPLAY_HEIGHT}[grasp{index}]')
            cells.append(f'[grasp{index}]')
            coordinates.append(f'{column * REPLAY_WIDTH}_{ZOO_HEIGHT + row * REPLAY_HEIGHT}')
    fields_start = len(ordered) + len(HANDS) * len(OBJECTS)
    for index, field in enumerate(FIELDS):
        inputs.extend(['-threads', '1', '-i', str(clips / f'smpl-{field}.mp4')])
        filters.append(
            f'[{fields_start + index}:v]fps={ATLAS_FPS},scale={FIELD_WIDTH}:{FIELD_HEIGHT},setsar=1,'
            f'tpad=start_mode=clone:start_duration=6.75:stop_mode=clone:stop_duration=6[smpl{index}]'
        )
        cells.append(f'[smpl{index}]')
        coordinates.append(f'{ZOO_WIDTH}_{index * FIELD_HEIGHT}')
    filters.append(f'{"".join(cells)}xstack=inputs={len(cells)}:layout={"|".join(coordinates)}:fill=black[atlas]')
    # Only blank areas that the page has already faded out or has yet to reveal.
    filters.append(
        f"[atlas]drawbox=x=0:y=0:w={ZOO_WIDTH}:h={ZOO_HEIGHT}:t=fill:color=black:enable='lt(t,0.70)+gte(t,14.40)',"
        f"drawbox=x={ZOO_WIDTH + FIELD_WIDTH}:y=0:w=512:h=372:t=fill:color=black:enable='gte(t,3.50)',"
        f"drawbox=x={ZOO_WIDTH}:y=0:w={FIELD_WIDTH}:h={len(FIELDS) * FIELD_HEIGHT}:t=fill:color=black:enable='lt(t,6.72)+gte(t,14.40)',"
        f"drawbox=x=0:y={ZOO_HEIGHT}:w={len(OBJECTS) * REPLAY_WIDTH}:h={len(HANDS) * REPLAY_HEIGHT}:t=fill:color=black:enable='lt(t,9.05)+gte(t,14.40)',"
        f"drawbox=x={len(OBJECTS) * REPLAY_WIDTH}:y={ZOO_HEIGHT}:w={FOCUS_WIDTH}:h={FOCUS_HEIGHT}:t=fill:color=black:enable='lt(t,13.58)'[collage]"
    )

    ffmpeg = ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y']
    with TemporaryDirectory(dir=OUTPUT) as directory:
        video = Path(directory) / 'zoo-collage.mp4'
        poster = Path(directory) / 'zoo-collage.jpg'
        subprocess.run([
            *ffmpeg, *inputs, '-filter_complex_threads', '4', '-filter_complex', ';'.join(filters),
            '-map', '[collage]', '-an', '-t', str(LOOP_DURATION), '-c:v', 'libx264', '-preset', 'fast',
            '-crf', '19', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(video),
        ], check=True)
        subprocess.run([*ffmpeg, '-ss', '3.9', '-i', str(video), '-frames:v', '1', '-q:v', '3', str(poster)], check=True)
        still = Path(directory) / 'opening-still.jpg'
        subprocess.run([*ffmpeg, '-i', str(video), '-vf', f'crop=512:372:{ZOO_WIDTH + FIELD_WIDTH}:0',
                        '-frames:v', '1', '-q:v', '2', str(still)], check=True)
        video.replace(OUTPUT / video.name)
        poster.replace(OUTPUT / poster.name)
        still.replace(OUTPUT / still.name)


if __name__ == '__main__':
    main()
