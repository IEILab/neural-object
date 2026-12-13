import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {decodeEmbeddingTrace, embeddingFrame, embeddingRanges, projectNativeHand} from '../../embedding-data.js';

const base=new URL('../../lab/embedding/',import.meta.url);
const manifest=JSON.parse(await readFile(new URL('trace.json',base),'utf8'));
const bytes=gunzipSync(await readFile(new URL(manifest.binary,base)));
const buffer=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
const data=decodeEmbeddingTrace(manifest,buffer);
assert.equal(manifest.frames,136);
assert.equal(data.arrays.embedding.length,136*18*128);
assert.equal(manifest.edges.length,17);
assert.equal(manifest.rows[0].step,0);
assert.equal(manifest.rows.at(-1).step,135);
assert(manifest.rows.at(-1).loss<manifest.rows[0].loss);
assert(embeddingFrame(data,'delta',0).every(v=>v===0));
for(let frame=0;frame<manifest.frames;frame++) {
  assert.equal(manifest.rows[frame].step,frame);
  assert.deepEqual(data.arrays.object_embedding.subarray(frame*128,(frame+1)*128),data.arrays.object_embedding.subarray(0,128));
}
const projection=projectNativeHand(data);
assert.equal(projection.length,136*18);
assert(projection.every(p=>p.every(Number.isFinite)&&p[0]>=0&&p[0]<=140&&p[1]>=0&&p[1]<=164));
assert.notDeepEqual(projection.slice(18,36),projection.slice(-18));
const ranges=embeddingRanges(data);
assert(Object.values(ranges).every(r=>r.limit>0&&r.rowMax>0));
assert.equal(manifest.validation.maximum_instrumented_loss_error,0);
assert.equal(manifest.validation.maximum_instrumented_q_gradient_error,0);
assert.equal(manifest.validation.unchanged_model_tensors,true);
assert.throws(()=>decodeEmbeddingTrace(manifest,buffer.slice(0,-4)));
assert.throws(()=>embeddingFrame(data,'delta',-1));
assert.throws(()=>embeddingFrame(data,'invented',0));
console.log(`PASS: ${manifest.frames} accepted native poses; 18 x 128 actual features per step; fixed duck embedding; finite projected FK; recording-wide scales; malformed data rejected`);

// Every selectable pair must match the native replay through its last pre-lift frame.
const {NativeHand,THREE}=await import('../../lab-scene.js');
for (const kind of ['xhand','sharpa']) {
  const rig=JSON.parse(await readFile(new URL(`../rigs/${kind}.json`,base)));
  const hand=new NativeHand(rig);
  const landmarks=[[0,[0,0,0]], ...rig.joints.map(j=>[j.body,j.pivot])];
  rig.bodies.forEach((body,i)=>{
    if(body.name.endsWith('_tip')) landmarks.push([i,[0,0,0]]);
    for(const site of body.sites??[]) if(site.name.endsWith('fingertip')) landmarks.push([i,site.pos]);
  });
  const objectGradients=new Set();
  for (const object of ['mug','duck','dumbbell','bottle','apple']) {
    const name=`${kind}-${object}`;
    const record=JSON.parse(await readFile(new URL(`pairs/${name}.json`,base)));
    const raw=gunzipSync(await readFile(new URL(`pairs/${record.binary}`,base)));
    const trace=decodeEmbeddingTrace(record,raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength));
    const replay=JSON.parse(await readFile(new URL(`../grasp/${name}.json`,base)));
    assert.equal(record.hand,kind);assert.equal(record.object,object);
    assert.equal(record.keypoint_names.length,landmarks.length);
    assert.deepEqual(rig.joints.map(j=>j.name),replay.jointNames);
    assert.equal(record.frames,replay.frames.findIndex(f=>f[rig.joints.length+11]>=2));
    assert.deepEqual(record.rows.map(r=>r.time),replay.frames.slice(0,record.frames).map(f=>f[0]));
    assert(embeddingFrame(trace,'delta',0).every(v=>v===0));
    assert(embeddingFrame(trace,'gradient',record.frames-1).some(v=>v!==0));
    assert(trace.arrays.object_embedding_gradient.some(v=>v!==0));
    const projected=projectNativeHand(trace);
    assert(projected.every(p=>p.every(Number.isFinite)));
    for(const frame of [0,Math.floor(record.frames/2),record.frames-1]){
      hand.set(replay.frames[frame].slice(1,1+rig.joints.length));
      const expected=landmarks.flatMap(([body,local])=>hand.nodes[body].localToWorld(new THREE.Vector3(...local)).toArray());
      const start=frame*expected.length;
      expected.forEach((x,i)=>assert(Math.abs(x-trace.arrays.keypoints[start+i])<1e-6,`${name} frame ${frame}, FK coordinate ${i}`));
    }
    objectGradients.add(trace.arrays.object_embedding_gradient.at(-1));
  }
  assert.equal(objectGradients.size,5);
}
console.log('PASS: all ten pairs match native FK, replay timestamps, last pre-lift pose and distinct object gradients');
