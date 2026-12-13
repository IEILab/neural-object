// Run against the local site preview to render the cover's workbench media.
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const args = process.argv.slice(2);
const fieldsOnly = args.includes('--fields-only');
const [output, preview = 'http://127.0.0.1:4197/agenticWR/'] = args.filter(arg => arg !== '--fields-only');
if (!output) throw new Error('Pass an output directory for the rendered clips.');
const profile = await mkdtemp(join(tmpdir(), 'worldstring-cover-capture-'));
const chrome = spawn(process.env.OPENING_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless', '--no-first-run', '--disable-background-networking', '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
let socket;
try {
  await mkdir(output, { recursive: true });
  let port;
  for (let attempt = 0; !port && attempt < 100; attempt++) {
    port = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').then(data => data.split('\n')[0], () => '');
    if (!port) await wait(100);
  }
  if (!port) throw new Error('Chrome did not start.');
  const [tab] = await fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json());
  socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((ready, fail) => {
    socket.onopen = ready;
    socket.onerror = fail;
  });
  let sequence = 0;
  const pending = new Map();
  socket.onmessage = ({data}) => {
    const {id, result, error} = JSON.parse(data);
    const callback = pending.get(id);
    if (!callback) return;
    pending.delete(id);
    if (error) callback.reject(new Error(error.message));
    else callback.resolve(result);
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, {resolve, reject});
    socket.send(JSON.stringify({id, method, params}));
  });
  async function evaluate(expression) {
    const result = await call('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  const base = new URL(preview);
  const {frameId} = await call('Page.navigate', {url: new URL('cover-capture', base).href});
  for (let attempt = 0; attempt < 80; attempt++) {
    const location = await evaluate('location.origin').catch(() => '');
    if (location === base.origin) break;
    await wait(100);
  }
  function moduleURL(name) {
    return JSON.stringify(new URL(`assets/${name}`, base).href);
  }
  async function encode(name, frameCount, capture, playbackFps = 12) {
    const frames = [];
    for (let offset = 0; offset < frameCount; offset += 8) {
      const length = Math.min(8, frameCount - offset);
      const batch = await evaluate(`Array.from({length:${length}}, (_,i)=>${capture}((${offset}+i)/12))`);
      frames.push(...batch.map(frame => Buffer.from(frame.split(',')[1], 'base64')));
    }
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(playbackFps),
      '-vcodec', 'mjpeg', '-i', 'pipe:0', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18',
      resolve(output, `${name}.mp4`),
    ], {input: Buffer.concat(frames)});
    console.log(`${name} · ${frameCount} frames at ${playbackFps} fps`);
  }
  if (!fieldsOnly) {
    const html = await readFile(new URL('../../../index.html', import.meta.url), 'utf8');
    const start = html.indexOf('<div class="grasp-layout" id="grasp-lab">');
    const section = html.slice(start, html.indexOf('</section>', start));
    await call('Page.setDocumentContent', {frameId, html: `<!doctype html><style>#grasp-canvas{width:288px;height:176px}</style>${section}`});
    await evaluate(`(async () => {
      const {mountGraspLab} = await import(${moduleURL('grasp-lab.js')});
      window.captureReplay = await mountGraspLab({capture:true});
    })()`);
    const hands = ['xhand', 'allegro', 'sharpa'];
    const objects = ['mug', 'dumbbell', 'duck', 'bottle', 'apple'];
    for (const hand of hands) {
      for (const object of objects) {
        const focus = hand === 'allegro' && object === 'duck';
        const [width, height] = focus ? [1216, 744] : [288, 176];
        await evaluate(`(async () => {
          const host = document.querySelector('#grasp-canvas');
          host.style.width = '${width}px';
          host.style.height = '${height}px';
          await window.captureReplay.select(${JSON.stringify(hand)}, ${JSON.stringify(object)});
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        })()`);
        // Sample the saved 8-second trajectory at 12 Hz and present it at 24 fps.
        await encode(`${hand}-${object}`, 96, 'window.captureReplay.frame', 24);
      }
    }
  }
  await call('Page.setDocumentContent', {frameId, html: '<!doctype html><div id="smpl" style="width:304px;height:216px"></div>'});
  await evaluate(`(async () => {
    const {THREE,createStage,resource} = await import(${moduleURL('lab-scene.js')});
    const {createObject} = await import(${moduleURL('lab-objects.js?v=20261201-workspace-display')});
    const [catalog, {placements}] = await Promise.all([resource('./lab/objects.json?v=20261127'), resource('./lab/placements.json')]);
    const meta = {...catalog.find(item=>item.id==='smpl_female'), id:'human', name:'Human', color:'#91c6d4', constrained:'human', learnedSdf:true};
    const stage = createStage(document.querySelector('#smpl'), {workspace:true});
    const human = await createObject(meta,{placement:placements.human,points:6500});
    stage.native.clear();
    stage.native.add(human.root);
    stage.scene.remove(...stage.scene.children.filter(node=>!node.isLight && node!==stage.native));
    stage.renderer.shadowMap.enabled = false;
    human.root.position.set(0,0,0);
    human.animate(0);
    const bounds = new THREE.Box3().setFromObject(human.root);
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const aspect = 304 / 216;
    const halfHeight = Math.max(size.y * .63, Math.hypot(size.x,size.z) * .59 / aspect);
    const camera = new THREE.OrthographicCamera(-halfHeight*aspect, halfHeight*aspect, halfHeight, -halfHeight, .01, 30);
    camera.position.copy(center).add(new THREE.Vector3(3.2,1.1,8));
    camera.lookAt(center);
    window.selectField = field => human.setMode(field==='occupancy'?'occupancy':'sdf',field==='normal');
    window.captureField = time => {
      human.animate(time);
      stage.renderer.render(stage.scene,camera);
      return stage.renderer.domElement.toDataURL('image/jpeg',.94);
    };
  })()`);
  for (const field of ['occupancy', 'sdf', 'normal']) {
    await evaluate(`window.selectField(${JSON.stringify(field)})`);
    await encode(`smpl-${field}`, 120, 'window.captureField');
  }
} finally {
  socket?.close();
  chrome.kill();
  await wait(400);
  await rm(profile, {recursive: true, force: true});
}
