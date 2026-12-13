import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {NativeHand, THREE} from '../../lab-scene.js';

const camera = new THREE.PerspectiveCamera();
camera.position.set(.4, .3, -.5);
camera.lookAt(0, 0, 0);
camera.updateMatrixWorld();
const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);

for (const file of ['xhand', 'left']) {
  const rig = JSON.parse(await readFile(new URL(`../../lab/rigs/${file}.json`, import.meta.url), 'utf8'));
  const hand = new NativeHand(rig.hand ?? rig);
  const home = hand.q.slice();
  for (const tip of [2, 5, 7, 9, 11]) {
    hand.set(home);
    const distal = hand.handles[tip].joint;
    const proximal = hand.data.bodies[hand.data.bodies[hand.handles[tip].body].parent].joint;
    for (const sign of [1, -1]) {
      const drag = distance => hand.dragFingertip(tip, up.clone().multiplyScalar(sign * distance), camera);
      drag(.3);
      const limitPose = hand.q.slice();
      for (const joint of [proximal, distal]) {
        assert.equal(limitPose[joint], hand.joints[joint].range[sign > 0 ? 1 : 0]);
      }
      drag(.03); // Extra travel against the stop must not accumulate.
      drag(-.002);
      for (const joint of [proximal, distal]) {
        assert((limitPose[joint] - hand.q[joint]) * sign > .01);
      }
      assert(hand.q.every((value, i) => i === proximal || i === distal || Math.abs(value - home[i]) < 1e-10));
    }
  }
}
console.log('PASS: five fingertips on both XHands reverse immediately at both joint limits');
