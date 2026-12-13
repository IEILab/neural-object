import { coverObscuresContent, onCoverVisibilityChange } from './cover-visibility.js';

export function mountProjectPage(mounts) {
  const root = document.documentElement;
  const header = document.querySelector('.header');
  const resize = new ResizeObserver(() => {
    root.style.setProperty('--site-header-height', `${header.offsetHeight}px`);
  });
  resize.observe(header);

  const nearby = new Set();
  let mounting = false;
  function distance(section) {
    const {top, bottom} = section.getBoundingClientRect();
    return Math.max(top - innerHeight * .45, innerHeight * .45 - bottom, 0);
  }
  async function mountNext() {
    if (mounting || coverObscuresContent() || !nearby.size) return;
    const section = [...nearby].sort((a, b) => distance(a) - distance(b))[0];
    nearby.delete(section);
    loader.unobserve(section);
    mounting = true;
    section.dataset.demoState = 'loading';
    try {
      await mounts[section.dataset.chapter]();
      section.dataset.demoState = 'ready';
    } catch (error) {
      section.dataset.demoState = 'error';
      console.error(`Could not load ${section.dataset.chapter}`, error);
    } finally {
      mounting = false;
      mountNext();
    }
  }
  const loader = new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      if (isIntersecting) nearby.add(target);
      else nearby.delete(target);
    }
    mountNext();
  }, { rootMargin: '260px 0px' });
  for (const name of Object.keys(mounts)) loader.observe(document.querySelector(`[data-chapter="${name}"]`));

  const states = new Map();
  let manualPair, updateFrame = 0;
  function updateVideos() {
    updateFrame = 0;
    const scores = new Map();
    for (const state of states.values()) {
      scores.set(state.pair, (scores.get(state.pair) || 0) + state.ratio);
    }
    if (!scores.get(manualPair)) manualPair = null;
    const active = manualPair || [...scores].filter(([, score]) => score > 0)
      .sort((a, b) => b[1] - a[1])[0]?.[0];
    const covered = coverObscuresContent();
    for (const [video, state] of states) {
      if (state.pair === active && state.ratio && state.resume && !covered && !document.hidden) {
        if (!video.paused) continue;
        state.autoRequested = true;
        video.play().catch(() => { state.autoRequested = false; });
      } else if (!video.paused) {
        state.autoPause = true;
        video.pause();
      }
    }
  }
  function scheduleVideos() {
    if (!updateFrame) updateFrame = requestAnimationFrame(updateVideos);
  }
  const videos = new IntersectionObserver(entries => {
    for (const {target, intersectionRatio} of entries) states.get(target).ratio = intersectionRatio;
    scheduleVideos();
  }, { rootMargin: `-${header.offsetHeight}px 0px 0px`, threshold: [0,.1,.25,.5,.75,1] });
  const posters = new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting) continue;
      target.poster = target.dataset.poster;
      posters.unobserve(target);
    }
  }, { rootMargin: '380px 0px' });
  document.querySelectorAll('[data-chapter="real-robot"] video').forEach(video => {
    const state = { pair: video.closest('.real-demo-pair'), ratio: 0, resume: true };
    states.set(video, state);
    video.addEventListener('play', () => {
      if (state.autoRequested) { state.autoRequested = false; return; }
      state.resume = true;
      manualPair = state.pair;
      scheduleVideos();
    });
    video.addEventListener('pause', () => {
      if (state.autoPause) { state.autoPause = false; return; }
      if (state.ratio && !document.hidden) state.resume = false;
    });
    videos.observe(video);
    if (video.dataset.poster) posters.observe(video);
  });
  onCoverVisibilityChange(() => { mountNext(); scheduleVideos(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) updateVideos();
    else scheduleVideos();
  });
}
