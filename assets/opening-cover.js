const header = document.querySelector('.header');
const stage = document.querySelector('.opening-stage');
const cover = stage.querySelector('.opening-cover');
const media = stage.querySelector('.opening-media');
const grid = stage.querySelector('.opening-grid');
const formatLabels = [...stage.querySelectorAll('.opening-format-keys span')];
const toggle = stage.querySelector('.opening-motion');
const video = stage.querySelector('.opening-atlas');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const portrait = matchMedia('(max-width: 820px) and (orientation: portrait)');

const atlasColumns = 10, tileWidth = 192, tileHeight = 140;
const wallWidth = atlasColumns * tileWidth, wallHeight = 5 * tileHeight;
const closeWidth = 704, closeHeight = 512;
const heroIndex = 22;
const cloudReveal = .97;
const neighborsReveal = 1.90;
const wallTime = 3.75; // Only the framing stops changing here. The objects keep moving.
const atlasFps = 24;

function makeTile(isHero, isCloud, delay) {
  const element = document.createElement('div');
  element.className = 'opening-tile';
  element.classList.toggle('opening-hero-tile', isHero);
  element.classList.toggle('opening-point-tile', isCloud);
  element.style.setProperty('--tile-delay', delay);
  const canvas = document.createElement('canvas');
  canvas.width = isHero ? closeWidth : tileWidth;
  canvas.height = isHero ? closeHeight : tileHeight;
  element.append(canvas);
  grid.append(element);
  return { element, context: canvas.getContext('2d', { alpha: false }) };
}

const tiles = Array.from({ length: 50 }, (_, index) => {
  const isHero = index === heroIndex;
  const distance = Math.abs(index % atlasColumns - heroIndex % atlasColumns)
    + Math.abs(Math.floor(index / atlasColumns) - Math.floor(heroIndex / atlasColumns));
  return {
    cloud: makeTile(isHero, true, distance * .047),
    surface: makeTile(isHero, false, distance * .047),
    x: isHero ? wallWidth : index % atlasColumns * tileWidth,
    y: isHero ? 0 : Math.floor(index / atlasColumns) * tileHeight,
    isHero,
  };
});

const requestVideoFrame = video.requestVideoFrameCallback?.bind(video) ?? requestAnimationFrame;
const cancelVideoFrame = video.cancelVideoFrameCallback?.bind(video) ?? cancelAnimationFrame;
let motionEnabled = !reducedMotion.matches;
let playing = false;
let updateFrame = 0;
let videoFrame = 0;
let sceneTime = 0;
let lastVideoTime = -1;
let layout;

function ease(from, to, time) {
  const amount = Math.max(0, Math.min(1, (time - from) / (to - from)));
  return amount * amount * (3 - 2 * amount);
}

function mix(from, to, amount) {
  return from + (to - from) * amount;
}

function measureScene() {
  const { width, height } = media.getBoundingClientRect();
  const columns = portrait.matches ? 3 : 5;
  const rows = Math.ceil(tiles.length / columns);
  const pairGap = 5, innerGap = 1, rowGap = 4;
  const pairWidth = (width - (columns - 1) * pairGap) / columns;
  const cellWidth = (pairWidth - innerGap) / 2;
  const cellHeight = (height - (rows - 1) * rowGap) / rows;
  let heroX, heroY, pairCenter;
  for (const [index, { cloud, surface }] of tiles.entries()) {
    // On desktop, retain the staggered row order of the source wall.
    const slot = portrait.matches ? index
      : Math.floor(index / atlasColumns) * atlasColumns + index % 2 * columns
        + Math.floor(index % atlasColumns / 2);
    const row = Math.floor(slot / columns);
    const rowSize = Math.min(columns, tiles.length - row * columns);
    const rowOffset = (columns - rowSize) * (pairWidth + pairGap) / 2;
    const pairLeft = rowOffset + slot % columns * (pairWidth + pairGap);
    const pairTop = row * (cellHeight + rowGap);
    if (index === heroIndex) {
      heroX = pairLeft + cellWidth * 1.5 + innerGap;
      heroY = pairTop + cellHeight / 2;
      pairCenter = pairLeft + pairWidth / 2;
    }
    for (const [offset, tile] of [cloud, surface].entries()) {
      const left = pairLeft + offset * (cellWidth + innerGap);
      Object.assign(tile.element.style, {
        left: `${left}px`, top: `${pairTop}px`, width: `${cellWidth}px`, height: `${cellHeight}px`,
      });
    }
  }

  const heroWidth = Math.min(cellWidth * 1.085, cellHeight * 1.36);
  const heroHeight = heroWidth * closeHeight / closeWidth;
  layout = {
    width, height, heroX, heroY, pairCenter, cellHeight,
    zoom: Math.min(width * (portrait.matches ? .97 : .83) / heroWidth, height * .78 / heroHeight),
    pairZoom: Math.min(width * (portrait.matches ? .97 : .87) / pairWidth, height * .59 / cellHeight),
  };
  placeScene(sceneTime);
}

function placeScene(time) {
  sceneTime = time;
  const { width, height, heroX, heroY, pairCenter, cellHeight, zoom, pairZoom } = layout;
  const pairIn = ease(cloudReveal, 1.79, time);
  const pullBack = ease(2.03, 3.68, time);
  const focusX = mix(heroX, pairCenter, pairIn);
  const scale = mix(mix(zoom * mix(.94, 1, ease(0, .72, time)), pairZoom, pairIn), 1, pullBack);
  const cameraX = mix(width / 2, focusX, pullBack) - focusX * scale;
  const cameraY = mix(height * .415, heroY, pullBack) - heroY * scale;
  grid.style.transform = pullBack < 1 ? `translate3d(${cameraX}px, ${cameraY}px, 0) scale(${scale})` : 'none';
  media.style.setProperty('--opening-neighbors', ease(neighborsReveal, 3.49, time));
  media.style.setProperty('--opening-hero-cloud', ease(cloudReveal, 1.68, time));
  media.style.setProperty('--opening-format-opacity', ease(1.42, 1.73, time) * (1 - ease(2.16, 2.58, time)));
  if (time >= 1.42 && time < 2.58) {
    const labelY = Math.max(4, cameraY + (heroY - cellHeight / 2) * scale - 23);
    formatLabels[0].style.left = `${cameraX + (2 * pairCenter - heroX) * scale}px`;
    formatLabels[1].style.left = `${cameraX + heroX * scale}px`;
    for (const label of formatLabels) label.style.top = `${labelY}px`;
  }
}

function paintTile({ context }, source, x, y) {
  const { width, height } = context.canvas;
  context.drawImage(source, x, y, width, height, 0, 0, width, height);
}

function paintCollage(source, time) {
  for (const { surface, cloud, x, y, isHero } of tiles) {
    if (time < neighborsReveal && !isHero) continue;
    paintTile(surface, source, x, y);
    if (time >= cloudReveal) paintTile(cloud, source, x, y + wallHeight);
  }
  cover.classList.add('has-motion-frame');
}

function paintVideoFrame(_now, metadata) {
  videoFrame = 0;
  if (video.paused) return;
  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    const time = metadata?.mediaTime ?? Math.floor(video.currentTime * atlasFps) / atlasFps;
    if (time !== lastVideoTime) {
      const cameraTime = Math.min(time, wallTime);
      if (cameraTime !== sceneTime) placeScene(cameraTime);
      paintCollage(video, time);
      lastVideoTime = time;
    }
  }
  videoFrame = requestVideoFrame(paintVideoFrame);
}

function setPlayback(play) {
  if (play === playing) return;
  playing = play;
  if (!play) {
    video.pause();
    return;
  }
  if (!video.hasAttribute('src')) video.src = video.dataset.src;
  video.play().catch(error => {
    if (error.name === 'AbortError') return;
    playing = false;
    motionEnabled = false;
    updateMotionLabel();
  });
}

function updateCover() {
  const { top, bottom } = cover.getBoundingClientRect();
  const headerBottom = header.getBoundingClientRect().bottom;
  const covered = top <= headerBottom + 1 && bottom >= innerHeight - 1;
  if (stage.classList.contains('is-covering-content') !== covered) {
    stage.classList.toggle('is-covering-content', covered);
    stage.dispatchEvent(new Event('covervisibilitychange'));
  }
  const visibleHeight = Math.min(bottom, innerHeight) - Math.max(top, headerBottom);
  setPlayback(motionEnabled && visibleHeight > 1 && !document.hidden);
}

function scheduleUpdate() {
  if (updateFrame) return;
  updateFrame = requestAnimationFrame(() => {
    updateFrame = 0;
    updateCover();
  });
}

function updateMotionLabel() {
  toggle.textContent = motionEnabled ? 'Pause motion' : 'Play motion';
}

if (reducedMotion.matches) {
  const poster = new Image();
  poster.addEventListener('load', () => {
    if (lastVideoTime >= 0) return;
    placeScene(wallTime);
    paintCollage(poster, wallTime);
  });
  poster.src = new URL('./home/opening-white-motion-poster.jpg', import.meta.url);
}

video.addEventListener('playing', () => {
  if (!videoFrame) videoFrame = requestVideoFrame(paintVideoFrame);
});
video.addEventListener('pause', () => {
  if (videoFrame) cancelVideoFrame(videoFrame);
  videoFrame = 0;
});

toggle.hidden = false;
toggle.addEventListener('click', () => {
  motionEnabled = !motionEnabled;
  updateMotionLabel();
  updateCover();
});
reducedMotion.addEventListener('change', () => {
  motionEnabled = !reducedMotion.matches;
  updateMotionLabel();
  updateCover();
});
addEventListener('scroll', scheduleUpdate, { passive: true });
new ResizeObserver(() => {
  measureScene();
  scheduleUpdate();
}).observe(media);
document.addEventListener('visibilitychange', updateCover);
addEventListener('pagehide', () => setPlayback(false));
addEventListener('pageshow', scheduleUpdate);
document.documentElement.style.setProperty('--site-header-height', `${header.offsetHeight}px`);
measureScene();
updateMotionLabel();
updateCover();
