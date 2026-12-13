// Complete, independently inferred surfaces. A pose is selected, never warped.
const pending = new Map();
const base = new URL('./lab/poses/', import.meta.url);

export function decodePoseAtlas(buffer) {
  const view = new DataView(buffer);
  if (buffer.byteLength < 20 || String.fromCharCode(...new Uint8Array(buffer, 0, 4)) !== 'AWPS' || view.getUint32(4, true) !== 1) throw Error('Invalid pose atlas');
  const count = view.getUint32(8, true), start = 16 + (count + 1) * 4;
  if (!count || start > buffer.byteLength) throw Error('Invalid pose atlas index');
  const offsets = new Uint32Array(buffer, 16, count + 1);
  if (offsets[0] !== 0 || start + offsets[count] !== buffer.byteLength) throw Error('Incomplete pose atlas');
  return Array.from({length: count}, (_, i) => {
    const at = start + offsets[i], end = start + offsets[i + 1];
    if (at + 8 > end) throw Error('Invalid pose frame');
    const vertices = view.getUint32(at, true), faces = view.getUint32(at + 4, true);
    if (!vertices || !faces || at + 8 + vertices * 12 + faces * 12 !== end) throw Error('Invalid pose geometry');
    return {positions: new Float32Array(buffer, at + 8, vertices * 3), indices: new Uint32Array(buffer, at + 8 + vertices * 12, faces * 3), count: vertices};
  });
}

export function nearestPose(manifest, state) {
  let index = 0;
  manifest.joints.forEach((name, axis) => {
    const values = manifest.axes[axis];
    let nearest = 0;
    values.forEach((v, i) => {if (Math.abs(v - state[name]) < Math.abs(values[nearest] - state[name])) nearest = i;});
    index = index * values.length + nearest;
  });
  return index;
}

async function inflate(response) {
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

function streamedPoses(id, manifest) {
  const frames = new Array(manifest.states.length);
  const requests = new Map();
  let fallback;
  const source = new URL(manifest.packedGeometry + '?v=20261201-pose-packets', base);
  function load(index) {
    if (frames[index]) return Promise.resolve(frames[index]);
    if (!requests.has(index)) requests.set(index, (async () => {
      if (fallback) return (await fallback).frames[index];
      const [offset, length] = manifest.packets[index];
      const last = offset + length - 1;
      const response = await fetch(source, { headers: {Range: `bytes=${offset}-${last}`} });
      if (response.status === 200 || response.status === 404 || response.status === 416) {
        if (response.body) await response.body.cancel().catch(() => {});
        fallback ??= loadPoseAtlas(id).catch(error => { fallback = null; throw error; });
        return (await fallback).frames[index];
      }
      if (response.status !== 206 || !response.headers.get('content-range')?.startsWith(`bytes ${offset}-${last}/`)) {
        throw Error('Pose packet unavailable');
      }
      const packet = decodePoseAtlas(await inflate(response));
      if (packet.length !== 1) throw Error('The pose packet must contain a single pose');
      return packet[0];
    })().then(frame => (frames[index] = frame)).finally(() => requests.delete(index)));
    return requests.get(index);
  }
  return {manifest, frames, load};
}

export function loadPoseAtlas(id, {stream = false} = {}) {
  const key = `${id}:${stream}`;
  if (!pending.has(key)) pending.set(key, (async () => {
    const response = await fetch(new URL(id + '.json?v=20261201-pose-packets', base));
    if (!response.ok) throw Error('Pose manifest unavailable');
    const manifest = await response.json();
    if (stream && manifest.packedGeometry && manifest.packets?.length === manifest.states.length) {
      return streamedPoses(id, manifest);
    }
    const binary = await fetch(new URL(manifest.geometry+'?v=20261029-constrained-poses-v1', base));
    if (!binary.ok) throw Error('Pose surfaces unavailable');
    const frames = decodePoseAtlas(await inflate(binary));
    if (frames.length !== manifest.states.length) throw Error('Pose surface/state mismatch');
    return {manifest, frames};
  })().catch(error => {pending.delete(key); throw error;}));
  return pending.get(key);
}
