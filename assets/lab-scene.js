import * as THREE from './vendor/three.module.js';
import { OrbitControls } from './vendor/OrbitControls.js';
import { resource, loadHand } from './workbench-data.js';
export { THREE, resource, loadHand };
export const copy=x=>JSON.parse(JSON.stringify(x));
export function geometry(data){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(data.vertices,3));g.setIndex(data.faces);g.computeVertexNormals();g.computeBoundingBox();return g;}
export function quaternion(q){return new THREE.Quaternion(q[1],q[2],q[3],q[0]);}
export function matrixQuaternion(m){return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().set(m[0],m[1],m[2],0,m[3],m[4],m[5],0,m[6],m[7],m[8],0,0,0,0,1));}
export function material(color){return new THREE.MeshStandardMaterial({color:Array.isArray(color)?new THREE.Color().setRGB(...color.slice(0,3)):color,roughness:.64,metalness:.13,side:THREE.DoubleSide});}
function meshPart(part){const mesh=new THREE.Mesh(geometry(part),material(part.color));mesh.position.fromArray(part.pos);mesh.quaternion.copy(part.matrix?matrixQuaternion(part.matrix):quaternion(part.quat));mesh.castShadow=true;mesh.receiveShadow=true;return mesh;}
export function createStage(host,{side='right',compact=false,workspace=false}={}){
 const renderer=new THREE.WebGLRenderer({antialias:true,alpha:false});renderer.setPixelRatio(Math.min(devicePixelRatio,1.65));renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;host.append(renderer.domElement);
 const scene=new THREE.Scene();scene.background=new THREE.Color(0xeef1f4);scene.fog=new THREE.Fog(0xeef1f4,4,8);
 scene.add(new THREE.HemisphereLight(0xffffff,0x667384,2.3));const light=new THREE.DirectionalLight(0xffffff,3);light.position.set(-1.2,3,2);light.castShadow=true;light.shadow.mapSize.set(1024,1024);Object.assign(light.shadow.camera,{left:-2,right:2,top:2,bottom:-2,near:.1,far:8});light.shadow.bias=-.001;light.shadow.normalBias=.002;scene.add(light);
 const fill=new THREE.DirectionalLight(0xd6e5ff,1);fill.position.set(2,1,-2);scene.add(fill);
 const native=new THREE.Group();native.rotation.x=-Math.PI/2;scene.add(native);
 const box=(size,pos,color)=>{const m=new THREE.Mesh(new THREE.BoxGeometry(...size),material(color));m.position.set(...pos);m.receiveShadow=true;native.add(m);return m;};
 box([1.96,1.36,.07],[0,0,.715],0x89959f);for(const x of [-.85,.85])for(const y of [-.55,.55])box([.05,.05,.68],[x,y,.34],0x586473);
 const floor=new THREE.Mesh(new THREE.PlaneGeometry(200,200),material(0xdbe1e7));floor.rotation.x=-Math.PI/2;floor.receiveShadow=true;scene.add(floor);
 const grid=new THREE.GridHelper(10,50,0xc5ced6,0xd1d9e0);grid.position.y=.002;grid.material.transparent=true;grid.material.opacity=.3;scene.add(grid);
 const camera=new THREE.PerspectiveCamera(35,1,.01,30);const controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=false;controls.enablePan=true;controls.minDistance=.18;controls.maxDistance=workspace?12:4;controls.maxPolarAngle=Math.PI*.49;
 const home={
  target:workspace?new THREE.Vector3(0,.65,0):new THREE.Vector3(0,compact?1.05:.92,compact?-.1:.04),
  position:workspace?new THREE.Vector3(3.2,3.2,4.2):new THREE.Vector3(side==='left'?.95:-.95,compact?1.48:1.65,compact?1.05:1.72)
 };
 const homeOffset=home.position.clone().sub(home.target);
 if(workspace){scene.fog.near=12;scene.fog.far=25;}
 function reset(){camera.position.copy(home.position);controls.target.copy(home.target);controls.update();}
 reset();
 function resize(){
  const w=host.clientWidth,h=host.clientHeight;if(!w||!h)return;
  renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();
  if(workspace){
   const atHome=camera.position.distanceToSquared(home.position)<1e-8&&controls.target.distanceToSquared(home.target)<1e-8;
   home.position.copy(home.target).addScaledVector(homeOffset,Math.max(1,1.32/camera.aspect));
   if(atHome)reset();
  }
 }
 const observer=new ResizeObserver(resize);observer.observe(host);resize();
 const raycaster=new THREE.Raycaster();function ray(e){const b=host.getBoundingClientRect();raycaster.setFromCamera(new THREE.Vector2(2*(e.clientX-b.left)/b.width-1,1-2*(e.clientY-b.top)/b.height),camera);return raycaster;}
 return {host,renderer,scene,native,camera,controls,home,reset,resize,ray,render:()=>renderer.render(scene,camera),dispose(){observer.disconnect();controls.dispose();renderer.dispose();}};
}
export class NativeHand {
 constructor(data){this.data=data;this.root=new THREE.Group();this.nodes=[];this.joints=data.joints;this.q=data.joints.map(j=>j.home);this.base=[];
  data.bodies.forEach((body,i)=>{const node=new THREE.Group();node.name=body.name;node.position.fromArray(body.pos);node.quaternion.copy(quaternion(body.quat));this.base.push({position:node.position.clone(),rotation:node.quaternion.clone()});this.nodes.push(node);(body.parent<0?this.root:this.nodes[body.parent]).add(node);body.geoms.forEach(g=>node.add(meshPart(g)));});
  this.handles=data.bodies.map((b,i)=>({body:i,joint:b.joint})).filter(x=>x.joint!==undefined);
  this.set(this.q);
 }
 set(q){this.q=q.map((v,i)=>THREE.MathUtils.clamp(v,...this.joints[i].range));this.joints.forEach((j,i)=>{const node=this.nodes[j.body],base=this.base[j.body],r=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...j.axis),this.q[i]);const pivot=new THREE.Vector3(...j.pivot);node.position.copy(base.position).add(pivot.clone().sub(pivot.clone().applyQuaternion(r)).applyQuaternion(base.rotation));node.quaternion.copy(base.rotation).multiply(r);});this.root.updateMatrixWorld(true);}
 // Fingertip and distal-link positions keep the loss sensitive to every bend.
 points(){this.root.updateMatrixWorld(true);return this.handles.map(({body})=>{const node=this.nodes[body];const b=new THREE.Box3();for(const child of node.children)if(child.isMesh){child.geometry.computeBoundingBox();b.union(child.geometry.boundingBox.clone().applyMatrix4(child.matrix));}const p=b.isEmpty()?new THREE.Vector3(0,0,.012):b.getCenter(new THREE.Vector3());return node.localToWorld(p);});}
 dragFingertip(index, delta, camera) {
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const sideways = delta.dot(right), rise = delta.dot(up);
  const tip = this.points()[index];
  const joints = [];
  for (let body = this.handles[index].body; body >= 0; body = this.data.bodies[body].parent) {
   const id = this.data.bodies[body].joint;
   if (id === undefined) continue;
   const joint = this.joints[id], node = this.nodes[body];
   const axis = new THREE.Vector3(...joint.axis).applyQuaternion(node.getWorldQuaternion(new THREE.Quaternion()));
   const pivot = node.localToWorld(new THREE.Vector3(...joint.pivot));
   // The lateral derivative remains defined at both joint limits.
   const lateral = axis.cross(tip.clone().sub(pivot)).dot(right);
   joints.push({id, lateral});
  }
  const q = this.q.slice();
  const damping = .015 ** 2;
  const norm = joints.reduce((sum, joint) => sum + joint.lateral ** 2, damping);
  // Vertical motion curls or opens the two fingertip hinges. Integrating from
  // the current pose lets even a short reverse drag leave a saturated limit.
  const curl = rise / .055;
  joints.forEach(({id, lateral}, depth) => {
   q[id] += (depth < 2 ? curl : 0) + sideways * lateral / norm;
  });
  this.set(q);
 }
}
export async function addRobot(stage,side){
 const src=side==='left'?await resource('./lab/rigs/left.json').catch(async()=>(await resource('./lab/rigs.json')).left):
  await Promise.all([resource('./lab/rigs/right-arm.json').catch(async()=>(await resource('./lab/rigs.json')).right.arm),loadHand('xhand')]).then(([arm,hand])=>({arm,hand}));
 const arm=new THREE.Group();src.arm.forEach(p=>arm.add(meshPart(p)));stage.native.add(arm);
 const hand=new NativeHand(src.hand);hand.root.position.fromArray(src.hand.mount.pos);hand.root.quaternion.copy(matrixQuaternion(src.hand.mount.matrix));stage.native.add(hand.root);
 return {arm,hand};
}
export function handleOverlay(stage,layer,{points,drag,dragBy,dragPlaneNormal,onStart=()=>{},label='Keypoint',labels=()=>[],draggable=()=>true}){
 let active=null,nodes=[],signature='';
 function move(e){
  if(!active||e.pointerId!==active.id)return;
  if(!(e.buttons & 1)){cancel();return;}
  const p=stage.ray(e).ray.intersectPlane(active.plane,new THREE.Vector3());
  if(!p)return;
  if(dragBy) {
   dragBy(active.i,p.clone().sub(active.previous));
   active.previous.copy(p);
  } else drag(active.i,p);
 }
 function end(e){if(active&&e.pointerId===active.id)cancel();}
 function cancel(){
  if(!active)return;
  const old=active;active=null;
  window.removeEventListener('pointermove',move,true);
  window.removeEventListener('pointerup',end,true);
  window.removeEventListener('pointercancel',end,true);
  window.removeEventListener('blur',cancel);
  old.node.classList.remove('dragging');
  if(old.node.hasPointerCapture(old.id))old.node.releasePointerCapture(old.id);
  stage.controls.enabled=true;
 }
 function rebuild(mask){cancel();layer.replaceChildren();nodes=mask.map((enabled,i)=>{
  const node=document.createElement(enabled?'button':'span');node.className=enabled?'lab-keypoint':'lab-keypoint-reference';
  if(enabled){node.type='button';node.addEventListener('pointerdown',e=>{
   if(active||e.button!==0||!e.isPrimary||!draggable(i))return;e.preventDefault();e.stopPropagation();onStart();
   const view=stage.camera.getWorldDirection(new THREE.Vector3()), preferred=dragPlaneNormal?.();
   const normal=preferred&&Math.abs(view.dot(preferred))>.08?preferred:view;
   const plane=new THREE.Plane().setFromNormalAndCoplanarPoint(normal,points()[i]);
   const previous=stage.ray(e).ray.intersectPlane(plane,new THREE.Vector3());
   if(!previous)return;
   active={i,node,id:e.pointerId,plane,previous};
   stage.controls.enabled=false;node.setPointerCapture(e.pointerId);node.classList.add('dragging');
   window.addEventListener('pointermove',move,true);
   window.addEventListener('pointerup',end,true);
   window.addEventListener('pointercancel',end,true);
   window.addEventListener('blur',cancel);
  });node.addEventListener('keydown',e=>{
   if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)||!draggable(i))return;
   e.preventDefault();onStart();
   const delta=new THREE.Vector3().setFromMatrixColumn(stage.camera.matrixWorld,e.key==='ArrowLeft'||e.key==='ArrowRight'?0:1)
    .multiplyScalar((e.key==='ArrowLeft'||e.key==='ArrowDown'?-1:1)*(e.shiftKey?.08:.04));
   if(dragBy)dragBy(i,delta);else drag(i,points()[i].add(delta));
  });}else node.setAttribute('aria-hidden','true');
  layer.append(node);return node;
 });}
 // A browser may release capture while the pointer is still held. Window
 // listeners continue the gesture until release, cancellation, or window blur.
 return {cancel,update(visible=true){
  const p=points(),mask=p.map((_,i)=>draggable(i)),next=mask.map(x=>x?'1':'0').join('');
  if(signature!==next){signature=next;rebuild(mask);}stage.camera.updateMatrixWorld();const names=labels();
  p.forEach((point,i)=>{const a=point.clone().project(stage.camera),node=nodes[i];
   if(mask[i]){node.setAttribute('aria-label',names[i]||`${label} ${i+1}`);node.title=(names[i]||`${label} ${i+1}`)+' — drag to move';}
   node.hidden=!visible||a.z< -1||a.z>1||Math.abs(a.x)>.98||Math.abs(a.y)>.96;
   node.style.transform=`translate(${(a.x*.5+.5)*stage.host.clientWidth}px,${(-a.y*.5+.5)*stage.host.clientHeight}px) translate(-50%,-50%)`;
  });
 },get dragging(){return !!active;}};
}
