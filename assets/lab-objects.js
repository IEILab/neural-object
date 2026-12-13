import { THREE,resource,geometry,material,copy } from './lab-scene.js';
import { createLocalProjector } from './representation-constraints.js';
import { loadPoseAtlas, nearestPose } from './object-pose-atlas.js?v=20261201-pose-packets';
import { decodeGeometry,geometryFor,orientation,sampleSurface,updateSamples,normalLines,deform } from './representation-workbench.js';
import { workspaceStartBuffer } from './workbench-data.js';
import { tabletopSoft } from './tabletop-soft.js?v=plush-handles';
const cache=new Map();
export async function loadWorkspaceStart(){
 const buffer=await workspaceStartBuffer();
 const headerSize=new DataView(buffer).getUint32(0,true), images=new Map();
 if(headerSize%4||headerSize>buffer.byteLength-4)throw Error('Invalid workspace starter');
 const entries=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,4,headerSize)));
 let offset=4+headerSize;
 for(const {source,descriptor,size} of entries){
  if(size<=0||offset+size>buffer.byteLength)throw Error('Invalid workspace mesh');
  images.set(source.id,{source,descriptor,data:decodeGeometry(buffer.slice(offset,offset+size))});
  offset+=size;
 }
 if(offset!==buffer.byteLength)throw Error('Incomplete workspace starter');
 return images;
}

function loadFullMesh(source, learned, descriptor, priority='auto'){
 const key=source.id+(learned?'-learned':'');
 if(!cache.has(key))cache.set(key,Promise.all([
  descriptor||resource('./representation/'+source.constraints),
  fetch(new URL(learned?'./lab/sdf/'+source.id+'.bin':'./representation/'+source.geometry,import.meta.url),{priority})
   .then(r=>{if(!r.ok)throw Error('SDF surface unavailable');return r.arrayBuffer();}).then(decodeGeometry),
 ]).catch(error=>{cache.delete(key);throw error;}));
 return cache.get(key);
}

export async function createObject(meta,{size=.34,points=4500,placement=null,startup=null}={}){
 let data,descriptor,source;
 if(meta.id==='cabinet')meta={...meta,constrained:'cabinet'};
 if(startup){({source,descriptor,data}=startup);}
 else if(meta.constrained){
  const catalog=await resource('./representation/catalog.json');source=catalog.find(o=>o.id===meta.constrained);
  [descriptor,data]=await loadFullMesh(source,meta.learnedSdf);
 }
 let g=data?geometryFor(data):geometry(await resource('./lab/'+meta.geometry));
 const display=new THREE.Group(),basis=new THREE.Group();display.add(basis);
 if(source&&!placement)basis.quaternion.copy(orientation(source.id,descriptor));
 const surface=new THREE.Mesh(g,material(meta.color));surface.castShadow=true;surface.receiveShadow=true;basis.add(surface);
 let samples=sampleSurface(g,points);updateSamples(samples,g);const pg=new THREE.BufferGeometry();pg.setAttribute('position',new THREE.BufferAttribute(samples.positions,3));
 const cloud=new THREE.Points(pg,new THREE.PointsMaterial({color:meta.color,size:.008,sizeAttenuation:true}));cloud.frustumCulled=false;cloud.visible=false;basis.add(cloud);
 const ng=new THREE.BufferGeometry();ng.setAttribute('position',normalLines(samples));const arrows=new THREE.LineSegments(ng,new THREE.LineBasicMaterial({color:0x30434f}));arrows.visible=false;basis.add(arrows);
 function updateNormals(){const next=normalLines(samples),current=ng.attributes.position;current.array.set(next.array);current.needsUpdate=true;ng.computeBoundingSphere();}
 basis.updateMatrixWorld(true);const box=new THREE.Box3().setFromObject(surface),extent=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3());if(placement){display.position.fromArray(placement.position);display.quaternion.fromArray(placement.quaternion);display.scale.setScalar(placement.scale);}else{display.scale.setScalar(size/Math.max(...extent));basis.position.copy(center).negate();basis.position.y+=extent.y*.5;}
 let projector,restFrames,preview,state=source?copy(source.state):null;
 if(source){projector=createLocalProjector(descriptor);preview=projector.preview(state);restFrames=source.parts.map(part=>({part,inverse:new THREE.Matrix4().set(...projector.partTransforms.get(part)).invert()}));}
 const original=g.attributes.position.array.slice();const bounds=g.boundingBox.clone(),span=bounds.getSize(new THREE.Vector3());
 const soft=meta.tabletop?tabletopSoft(meta.tabletop,g):null;
 const anchorVertices=[];const anchors=[];
 if(!source&&!soft){for(const dir of [[-1,0,0],[1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]){let id=0,best=-Infinity;for(let i=0;i<original.length/3;i++){const score=dir.reduce((s,x,j)=>s+x*original[i*3+j],0);if(score>best){best=score;id=i;}}anchorVertices.push(id);anchors.push(new THREE.Vector3().fromArray(original,id*3));}}
 let offsets=anchors.map(()=>new THREE.Vector3()),mode='sdf',normals=false;
 const rigidAtlas=!!(source&&meta.learnedSdf&&descriptor.type!=='skinning');
 let atlas=null,atlasPromise=null,frameIndex=-1,poseRequest=0,displayedState=state;
 let fullDetail=!startup, detailRequest=null, disposed=false;
 const humanControls=new Set(['Head','Left hand','Right hand','Left foot','Right foot']);
 const animalControls=new Set(['Nose Tip','Left front foot','Right front foot','Left rear foot','Right rear foot','Tail tip']);
 const controlIndices=new Set(source?source.handles.map((h,i)=>h.draggable&&(source.id==='human'?humanControls.has(h.label):descriptor.type==='skinning'?animalControls.has(h.label):h.primary)?i:-1).filter(i=>i>=0):(soft?.labels??anchors).map((_,i)=>i));
 function prepare(){
  if(!rigidAtlas||frameIndex>=0)return Promise.resolve();
  if(!atlasPromise)atlasPromise=loadPoseAtlas(source.id,{stream:!!startup}).then(async value=>{atlas=value;await applyInferredPose();}).catch(error=>{atlas=null;atlasPromise=null;throw error;});
  return atlasPromise;
 }
 function replaceMesh(mesh){
  const previous=g;g=geometryFor(mesh);surface.geometry=g;previous.dispose();
  samples=null;
 }
 function refreshSamples(){
  if(mode!=='occupancy'&&!normals)return;
  samples??=sampleSurface(g,points);
  updateSamples(samples,g);
  pg.attributes.position.array.set(samples.positions);pg.attributes.position.needsUpdate=true;
  if(normals)updateNormals();
 }
 function showPose(next){
  state=displayedState=copy(atlas.manifest.states[next]);preview=projector.preview(state);
  if(next===frameIndex)return;
  frameIndex=next;
  replaceMesh(atlas.frames[next]);refreshSamples();
 }
 function applyInferredPose(pose=state){
  if(!atlas)return;
  const next=nearestPose(atlas.manifest,pose),request=++poseRequest;
  if(atlas.frames[next]){showPose(next);return;}
  state=displayedState;
  const task=atlas.load(next).then(()=>{if(!disposed&&request===poseRequest)showPose(next);});
  // Playback can move on while a frame is in flight. A subsequent pose request can retry.
  task.catch(()=>{});
  return task;
 }
 function upgrade(priority='auto'){
  if(fullDetail||frameIndex>=0||disposed)return Promise.resolve();
  detailRequest??=loadFullMesh(source,meta.learnedSdf,descriptor,priority).then(([,mesh])=>{
   if(frameIndex>=0||disposed)return;
   data=mesh;replaceMesh(data);fullDetail=true;
   if(rigidAtlas)refreshSamples();else update();
  }).catch(error=>{detailRequest=null;throw error;});
  return detailRequest;
 }
 function update(){if(rigidAtlas){applyInferredPose();return;}if(source){preview=deform(data,projector,state,g,restFrames);state=copy(preview.state);}else{const p=g.attributes.position.array;for(let i=0;i<p.length/3;i++){const v=new THREE.Vector3().fromArray(original,i*3),delta=new THREE.Vector3();anchors.forEach((a,j)=>{const strength=Math.exp(-v.distanceToSquared(a)/(.12*span.lengthSq()));delta.addScaledVector(offsets[j],strength);});v.add(delta).toArray(p,i*3);}g.attributes.position.needsUpdate=true;g.computeVertexNormals();g.computeBoundingSphere();}
 refreshSamples();}
 function handles(){basis.updateMatrixWorld(true);if(soft)return soft.handles().map(p=>basis.localToWorld(p));return source?preview.handles.map(p=>basis.localToWorld(new THREE.Vector3(...p))):anchorVertices.map(i=>basis.localToWorld(new THREE.Vector3().fromArray(g.attributes.position.array,i*3)));}
 function drag(i,point){if(!controlIndices.has(i)||(rigidAtlas&&!atlas))return;basis.updateMatrixWorld(true);const target=basis.worldToLocal(point.clone());if(soft){soft.drag(i,target);refreshSamples();return;}if(source)state=projector.project(state,i,target.toArray()).state;else offsets[i].copy(target).sub(anchors[i]);update();}
 function animate(t){if(soft){soft.animate(t);refreshSamples();return;}if(rigidAtlas&&!atlas)return;
  if(source){state=copy(source.state);if(descriptor.type==='skinning'){const pose=state.pose;for(let j=3;j<Math.min(pose.length,66);j+=6)pose[j]+=.11*Math.sin(t*1.4+j*.7);}else{const names=Object.keys(state);names.forEach((name,i)=>{if(typeof state[name]!=='number')return;const limits=descriptor.joint_limits?.[name]||projector.limits?.[name];if(limits)state[name]=THREE.MathUtils.lerp(limits[0],limits[1],.13+.36*(.5-.5*Math.cos(t*.8+i*.6)));});}update();}
  else if(meta.family==='deformable'||meta.family==='skinned'){offsets.forEach((o,i)=>o.set(Math.sin(t*1.1+i)*.025,Math.sin(t*1.3+i*.8)*.05,Math.cos(t+i)*.02));update();}
  else display.rotation.y=.12*Math.sin(t*.7);
 }
 function setMode(next,normal=false){mode=next;normals=normal;surface.visible=mode!=='occupancy';cloud.visible=mode==='occupancy';arrows.visible=normals&&mode==='sdf';refreshSamples();}
 return {meta,root:display,surface,handles,handleLabels:soft?soft.labels:source?source.handles.map(h=>h.label):anchors.map((_,i)=>`Keypoint ${i+1}`),canDrag:i=>controlIndices.has(i)&&(!rigidAtlas||frameIndex>=0),prepare,upgrade,setInferredPose:applyInferredPose,get ready(){return !rigidAtlas||frameIndex>=0;},get frameIndex(){return frameIndex;},drag,animate,setMode,get mode(){return mode;},get normals(){return normals;},reset(){if(soft){soft.reset();refreshSamples();return;}if(source)state=copy(source.state);else offsets.forEach(v=>v.set(0,0,0));if(!placement)display.rotation.set(0,0,0);update();},dispose(){disposed=true;g.dispose();pg.dispose();ng.dispose();surface.material.dispose();cloud.material.dispose();arrows.material.dispose();},get state(){return soft?soft.state():state||offsets.map(v=>v.toArray());}};
}
