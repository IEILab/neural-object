import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {geometry, THREE} from '../../lab-scene.js';
import {tabletopSoft} from '../../tabletop-soft.js';

for (const [kind, file, count] of [['octopus', '096-octopus', 5], ['croissant', '121-croissant-plush', 3]]) {
  const mesh = geometry(JSON.parse(await readFile(new URL(`../../lab/${file}.json`, import.meta.url), 'utf8')));
  const soft = tabletopSoft(kind, mesh);
  const home = soft.handles(), rest = mesh.attributes.position.array.slice();
  const floor = mesh.boundingBox.min.z;
  assert.equal(home.length, count);
  for (const [i, point] of home.entries()) {
    for (const sign of [1, -1]) {
      const target = point.clone().add(new THREE.Vector3(sign * .08, 0, .03));
      soft.drag(i, target);
      soft.handles().forEach((p, j) => assert(p.distanceTo(j === i ? target : home[j]) < 1e-6));
      const positions = mesh.attributes.position.array;
      assert(positions.some((value, j) => j % 3 === 0 && Math.abs(value - rest[j]) > .01 &&
        Math.abs(rest[j] - point.x) > .001), 'Nearby vertices should follow the handle');
    }
    soft.drag(i, point.clone().setZ(floor - 1));
    assert(mesh.boundingBox.min.z >= floor);
    assert(mesh.attributes.normal.array.every(Number.isFinite));
    soft.reset();
    assert.deepEqual(mesh.attributes.position.array, rest);
  }
  console.log(`PASS: ${kind}, ${count} independent handles, direction reversal, table clearance and reset`);
}
