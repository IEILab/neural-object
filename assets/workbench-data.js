const resources = new Map();

export function resource(path) {
  if (!resources.has(path)) resources.set(path, fetch(new URL(path, import.meta.url)).then(response => {
    if (!response.ok) throw Error(`Asset unavailable: ${path}`);
    return response.json();
  }).catch(error => {
    resources.delete(path);
    throw error;
  }));
  return resources.get(path);
}

export function loadHand(kind) {
  return resource(`./lab/rigs/${kind}.json`).catch(async () => {
    const rigs = await resource('./lab/rigs.json');
    return kind === 'xhand' ? rigs.right.hand : rigs[kind];
  });
}

let starter;
export function workspaceStartBuffer() {
  starter ??= fetch(new URL('./lab/workspace-start.bin.gz?v=20261201', import.meta.url)).then(response => {
    if (!response.ok) throw Error('Workspace starter unavailable');
    return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }).catch(error => { starter = null; throw error; });
  return starter;
}

export const replayPath = (hand, object) => `./lab/grasp/${hand}-${object}.json?v=20261029-grasp-zoo-polish-v3`;

export function preloadWorkspace() {
  return Promise.allSettled([
    workspaceStartBuffer(), resource('./lab/rigs/left.json'), resource('./lab/rigs/right-arm.json'),
    loadHand('xhand'), resource('./lab/objects.json?v=20261127'),
    resource('./demos/catalog.json?v=20261127'), resource('./lab/placements.json'),
  ]);
}

export function preloadGrasp() {
  return Promise.allSettled([loadHand('xhand'), resource('./lab/arm.json'), resource(replayPath('xhand', 'mug'))]);
}
