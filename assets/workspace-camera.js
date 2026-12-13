import * as THREE from './vendor/three.module.js';

const up = new THREE.Vector3(0, 1, 0);
const radians = THREE.MathUtils.degToRad;

// Judge lines of sight against world-space bounds of the other objects, individual
// arm links and table pieces. The selected surface provides the sight-line targets.
export function workspaceCamera(stage) {
  const {camera, controls, native} = stage;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let flight;
  function cancel() { flight = null; }
  controls.addEventListener('start', cancel);

  function frame(subject, preferred, {topDown=false}={}) {
    native.updateMatrixWorld(true);
    const targets = [], targetMeshes = [], blockers = [], bounds = new THREE.Box3();
    const handSurface = subject.children.find(child => child.isMesh && child.userData.fieldDisplay);
    native.traverse(mesh => {
      if (!mesh.isMesh || (mesh.userData.fieldDisplay && mesh !== handSurface)) return;
      let parent = mesh;
      while (parent && parent !== subject) parent = parent.parent;
      if (parent && handSurface && mesh !== handSurface) return;
      const geometry = mesh.geometry;
      geometry.computeBoundingBox();
      const box = geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
      if (!parent) { blockers.push(box); return; }
      bounds.union(box);
      targetMeshes.push(mesh);
      const points = geometry.attributes.position;
      for (let i = 0; i < points.count; i += Math.ceil(points.count / 150)) {
        targets.push(new THREE.Vector3().fromBufferAttribute(points, i).applyMatrix4(mesh.matrixWorld));
      }
    });
    if (bounds.isEmpty()) return;
    const center = bounds.getCenter(new THREE.Vector3());
    const offsets = targets.map(p => p.clone().sub(center));
    const diameter = bounds.getSize(new THREE.Vector3()).length();
    const samples = targets.filter((_, i) => i % Math.max(1, Math.ceil(targets.length/100)) === 0);
    const start = camera.position.clone().sub(controls.target);
    const heading = (preferred || start).clone();
    const azimuth = Math.atan2(heading.x, heading.z);
    const eye = new THREE.Vector3(), ray = new THREE.Ray(), hit = new THREE.Vector3();
    const vertical = Math.tan(radians(camera.fov / 2));
    const viewport = stage.host.getBoundingClientRect(), panel = stage.host.parentElement;
    // Hidden overlays have a zero rect at the page origin. Only reserve
    // screen space for controls that actually participate in layout.
    const toolbar = panel.querySelector('.lab-view-controls').getBoundingClientRect();
    const hint = panel.querySelector('.lab-interaction-hint').getBoundingClientRect();
    const upper = toolbar.height ? toolbar.bottom - viewport.top + 12 : 0;
    const lower = hint.height ? viewport.bottom - hint.top + 12 : 0;
    const usableHeight = Math.max(.35, 1-(upper+lower)/viewport.height);
    const shift = (upper-lower)/viewport.height;
    let best;
    const elevations = handSurface ? [8, 16, 24, 38, 54, 70] : topDown ? [62, 76] : [24, 42, 62, 76];
    for (const elevation of elevations) for (let k = 0; k < 12; k++) {
      const phi = azimuth + k * Math.PI / 6;
      const dir = new THREE.Vector3().setFromSphericalCoords(1, radians(90-elevation), phi);
      const right = up.clone().cross(dir).normalize(), top = dir.clone().cross(right);
      // Fit the projected silhouette in perspective, leaving room for the controls.
      const distance = Math.max(controls.minDistance, ...offsets.map(p => {
        const depth=p.dot(dir);
        return depth + Math.max(Math.abs(p.dot(right))/(vertical*camera.aspect*.80),
          Math.abs(p.dot(top)-shift*vertical*depth)/(vertical*usableHeight*.91));
      })) * 1.07;
      const aim = center.clone().addScaledVector(top, shift*vertical*distance);
      eye.copy(aim).addScaledVector(dir, distance);
      let blocked = 0, backdrop = 0, xx = 0, yy = 0, xy = 0;
      for (const point of samples) {
        ray.origin.copy(eye);ray.direction.subVectors(point, eye).normalize();
        const range = eye.distanceTo(point);
        let nearest = Infinity;
        for (const box of blockers) {
          if (box.containsPoint(eye)) { nearest = 0; break; }
          if (ray.intersectBox(box, hit)) nearest = Math.min(nearest, eye.distanceTo(hit));
        }
        if (nearest < range - .0005) blocked++;
        else if (nearest < range + diameter*1.7) backdrop++;
        const delta = point.clone().sub(center), x = delta.dot(right), y = delta.dot(top);
        xx += x*x; yy += y*y; xy += x*y;
      }
      const area = Math.sqrt(Math.max(0,xx*yy-xy*xy)) / (samples.length*diameter*diameter);
      const score = blocked * 10 + backdrop/samples.length*.8 - 28*area +
        (1 - Math.cos(phi-azimuth))*(preferred ? 1.15 : .35) + Math.abs(elevation-34)/115;
      if (!best || score < best.score) best = {score, dir, right, top, distance};
    }
    // Fit the final angle to the complete geometry, including thin tips that
    // the cheaper visibility samples may have missed.
    let distance = best.distance;
    const p = new THREE.Vector3();
    for (const mesh of targetMeshes) {
      const vertices = mesh.geometry.attributes.position;
      for (let i = 0; i < vertices.count; i++) {
        p.fromBufferAttribute(vertices,i).applyMatrix4(mesh.matrixWorld).sub(center);
        const depth=p.dot(best.dir);
        distance=Math.max(distance,1.07*(depth+Math.max(Math.abs(p.dot(best.right))/(vertical*camera.aspect*.80),
          Math.abs(p.dot(best.top)-shift*vertical*depth)/(vertical*usableHeight*.91))));
      }
    }
    const aim = center.clone().addScaledVector(best.top, shift*vertical*distance);
    flight = {time:performance.now(), from:controls.target.clone(), to:aim,
      start:new THREE.Spherical().setFromVector3(start), end:new THREE.Spherical().setFromVector3(best.dir.multiplyScalar(distance))};
    if (reducedMotion.matches) update(flight.time + 620);
  }

  function update(now) {
    if (!flight) return;
    const {time, from, to, start, end} = flight;
    const t = THREE.MathUtils.clamp((now-time)/620, 0, 1), s = t*t*(3-2*t);
    const turn = Math.atan2(Math.sin(end.theta-start.theta), Math.cos(end.theta-start.theta));
    controls.target.lerpVectors(from, to, s);
    camera.position.setFromSphericalCoords(
      THREE.MathUtils.lerp(start.radius,end.radius,s), THREE.MathUtils.lerp(start.phi,end.phi,s), start.theta+turn*s
    ).add(controls.target);
    controls.update();
    if (t === 1) cancel();
  }
  return {frame, update, cancel};
}
