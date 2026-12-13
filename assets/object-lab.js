import {THREE,createStage,addRobot,handleOverlay,resource} from './lab-scene.js?v=20261210-soft-table';
import {createObject,loadWorkspaceStart} from './lab-objects.js?v=plush-handles';
import {coverObscuresContent,onCoverVisibilityChange} from './cover-visibility.js';
import {workspaceCamera} from './workspace-camera.js?v=visible-insets';
import {loadHandField,showHandField} from './workspace-hand.js?v=20261203-separate-fingers';
export async function mountObjectLab(updateGuide){
 const root=document.querySelector('#object-lab'),host=root.querySelector('.lab-canvas'),stage=createStage(host,{workspace:true});
 const [catalog,demos,{placements},left,right,starter,handField]=await Promise.all([resource('./lab/objects.json?v=20261127'),resource('./demos/catalog.json?v=20261127'),resource('./lab/placements.json?v=tabletop-plush'),addRobot(stage,'left'),addRobot(stage,'right'),loadWorkspaceStart().catch(()=>new Map()),loadHandField()]);
 const entries=[['pliers','pliers','Pliers','#c18b6c'],['faucet','partnet_faucet_1370','Faucet','#7ba9b8'],['rope','081-stripe-rope','Striped Rope','#83caca'],['cloth','008-pink-cloth','Pink Cloth','#e99db2'],['octopus','096-octopus','Octopus Plush','#9986bc'],['croissant','121-croissant-plush','Croissant Plush','#c39258'],['human','smpl_female','Human','#91c6d4'],['horse','smal_equidae','Horse','#b88b61'],['cow','smal_bovidae','Cow','#9caa8f'],['hippo','smal_hippopotamidae','Hippo','#9b9db9'],['toilet',null,'Toilet','#d6dfdb'],['cabinet','cabinet','Cabinet','#96704c']];
 const instances=new Map(),buttons=new Map();let selected=null,playing=false,visible=false,time=0,last=0,revision=0,family='all',zooId='cabinet',pcaPlaying=true;
 const cameraFocus=workspaceCamera(stage);
 const robots={left,right};
 const handFields={left:showHandField(left.hand,handField,true),right:showHandField(right.hand,handField,false)};
 function selectedDisplay(){return instances.get(selected)||handFields[selected];}
 function allDisplays(){return [...instances.values(),...Object.values(handFields)];}
 let playRequest=0;const hint=root.querySelector('.lab-interaction-hint');
 const workspaceModes=root.querySelectorAll('[data-workspace-mode]');
 const selectedModes=root.querySelectorAll('[data-lab-mode]');
 const normalControl=root.querySelector('.lab-normal');
 const normalInput=normalControl.querySelector('input');
 const handControls=new Set([2,5,7,9,11]);
 function syncDisplayControls(){
  const object=selectedDisplay();
  const objects=allDisplays();
  for(const button of workspaceModes){
   button.setAttribute('aria-pressed',String(objects.every(item=>item.mode===button.dataset.workspaceMode)));
  }
  for(const button of selectedModes){
   button.disabled=!object;
   button.setAttribute('aria-pressed',String(object?.mode===button.dataset.labMode));
  }
  normalControl.hidden=!instances.has(selected)||object?.mode!=='sdf';
  normalInput.disabled=normalControl.hidden;
  normalInput.checked=object?.normals??false;
 }
 function syncPose(){const o=instances.get(selected);root.dataset.pose=JSON.stringify(o?.state||null);root.dataset.poseFrame=String(o?.frameIndex??-1);}
 for(const [side,robot] of Object.entries(robots)){robot.hand.root.userData.focusId=side;}
 function focus(id,zoom=true){
  cameraFocus.cancel();
  if((zoom||!id)&&stage.camera.zoom!==1){stage.camera.zoom=1;stage.camera.updateProjectionMatrix();}
  playing=false;++playRequest;syncPlay();selected=id;const object=instances.get(id),robot=robots[id];root.dataset.selected=id||'workspace';buttons.forEach((b,key)=>b.setAttribute('aria-pressed',String(key===id)));
  root.querySelector('#lab-focus-name').textContent=object?.meta.name||(robot?`${id==='left'?'Left':'Right'} XHand`:'Workspace');
  syncDisplayControls();
  syncPose();hint.hidden=!id;hint.textContent=robot?'Drag a fingertip':'Drag the larger points · Small dots show reference keypoints';
  if(object?.meta.tabletop)hint.textContent=id==='rope'?'Drag either end along the table':
    id==='cloth'?'Drag the highlighted corner up or down':'Drag a highlighted point to deform the plush';
  if(object&&!object.ready){hint.textContent='Loading object poses…';object.prepare().then(()=>{if(selected===id){hint.textContent='Drag the larger points · Motion stays within joint limits';syncPose();}}).catch(()=>{if(selected===id)hint.textContent='Could not load object poses. Select the object to retry.';});}
  else if(object)object.upgrade().catch(()=>{});
  if(zoom===true&&(object||robot)){
   const subject=object?.root||robot.hand.root;
   // Face the palm from the finger side, away from its mounting flange.
   let preferred=robot?(id==='left'?new THREE.Vector3(0,-1,0):new THREE.Vector3(1,0,0))
     .applyQuaternion(subject.getWorldQuaternion(new THREE.Quaternion())):null;
   if(id==='cabinet'){
    const drawer=object.handleLabels.indexOf('Drawer');
    if(drawer>=0)preferred=object.handles()[drawer].sub(new THREE.Box3().setFromObject(object.surface).getCenter(new THREE.Vector3()));
   }
   // Look down on the plush toys so the far handles stay clear of the body
   // and the robot hands on either side of the table.
   const plush=id==='octopus'||id==='croissant';
   cameraFocus.frame(subject,plush?new THREE.Vector3(0,0,1):preferred,{topDown:plush});
  } else if(zoom==='guide'&&object){
   const box=new THREE.Box3().setFromObject(object.root),center=box.getCenter(new THREE.Vector3());
   const distance=Math.max(.42,box.getSize(new THREE.Vector3()).length()*1.8);
   const direction=stage.camera.position.clone().sub(stage.controls.target).normalize();
   stage.controls.target.copy(center);stage.camera.position.copy(center).addScaledVector(direction,distance);stage.controls.update();
  }
 }
 function addFocus(id,name){const b=document.createElement('button');b.type='button';b.textContent=name;b.dataset.focus=id;b.setAttribute('aria-pressed','false');b.addEventListener('click',()=>focus(id));buttons.set(id,b);root.querySelector('#lab-focus-list').append(b);}
 await Promise.all(entries.map(async([id,catalogId,name,color])=>{
  const tabletop=id==='rope'||id==='cloth';
  const plush=id==='octopus'||id==='croissant';
  const meta={...catalog.find(o=>o.id===catalogId), id,name,color,
    ...(tabletop?{tabletop:id,geometry:`soft/${catalogId}.json`}:plush?{tabletop:id}:{constrained:id,learnedSdf:true})};
  const object=await createObject(meta,{placement:placements[id],points:6500,startup:starter.get(id)});
  object.root.userData.focusId=id;stage.native.add(object.root);instances.set(id,object);
 }));
 entries.forEach(([id,,name])=>addFocus(id,name));addFocus('left','Left XHand');addFocus('right','Right XHand');
 function dragPlaneNormal(){
  if(selected==='rope')return new THREE.Vector3(0,1,0);
  if(selected==='cloth'){
   const facing=stage.camera.getWorldDirection(new THREE.Vector3());
   facing.y=0;return facing.normalize();
  }
  return null;
 }
 const objectOverlay=handleOverlay(stage,root.querySelector('.lab-object-handles'),{points:()=>instances.get(selected)?.handles()||[],label:'Object keypoint',dragPlaneNormal,draggable:i=>!!instances.get(selected)?.canDrag(i),labels:()=>instances.get(selected)?.handleLabels||[],onStart:()=>{cameraFocus.cancel();playing=false;++playRequest;syncPlay();},drag:(i,p)=>{instances.get(selected)?.drag(i,p);root.dataset.poseRevision=String(++revision);syncPose();}});
 const handOverlay=handleOverlay(stage,root.querySelector('.lab-hand-handles'),{points:()=>robots[selected]?.hand.points()||[],label:'XHand keypoint',onStart:()=>{cameraFocus.cancel();playing=false;++playRequest;syncPlay();},draggable:i=>handControls.has(i),dragBy:(i,delta)=>{robots[selected]?.hand.dragFingertip(i,delta,stage.camera);root.dataset.handRevision=String(++revision);}});
 function syncPlay(){root.querySelector('[data-lab-play]').textContent=playing?'Pause':'Play';}
 root.querySelector('[data-lab-play]').addEventListener('click',()=>{
  playing=!playing;
  const token=++playRequest;
  syncPlay();
  if(playing)for(const object of instances.values())object.prepare().catch(()=>{
   if(token===playRequest){hint.hidden=false;hint.textContent='Could not load object poses. Pause and play to retry.';}
  });
 });syncPlay();
 root.querySelector('[data-lab-reset]').addEventListener('click',()=>{++playRequest;instances.forEach(o=>o.reset());Object.values(robots).forEach(r=>r.hand.set(r.hand.joints.map(j=>j.home)));playing=false;syncPlay();syncPose();});
 root.querySelector('#lab-overview').addEventListener('click',()=>{focus(null,false);stage.reset();});
 for(const button of workspaceModes){
  button.disabled=false;
  button.addEventListener('click',()=>{
   for(const object of allDisplays()) object.setMode(button.dataset.workspaceMode);
   syncDisplayControls();
  });
 }
 for(const button of selectedModes){
  button.addEventListener('click',()=>{
   const object=selectedDisplay();
   if(!object)return;
   object.setMode(button.dataset.labMode,object.normals);
   syncDisplayControls();
  });
 }
 normalInput.addEventListener('change',()=>{
  const object=instances.get(selected);
  if(object?.mode==='sdf') object.setMode(object.mode,normalInput.checked);
 });
 syncDisplayControls();
 // Raycast only triangle surfaces. Hidden point clouds use a 1 m default
 // pick radius in Three.js and previously intercepted clicks on other objects.
 const pickMeshes=[];stage.native.traverse(node=>{if(node.isMesh&&node.visible)pickMeshes.push(node);});
 function pickAt(x,y){stage.native.updateMatrixWorld(true);stage.camera.updateMatrixWorld();const hit=stage.ray({clientX:x,clientY:y}).intersectObjects(pickMeshes,false)[0];let node=hit?.object;while(node&&!node.userData.focusId)node=node.parent;return node?.userData.focusId||null;}
 let down=null;
 host.addEventListener('pointerdown',e=>{if(e.button!==0||!e.isPrimary)return;down={id:e.pointerId,x:e.clientX,y:e.clientY,object:pickAt(e.clientX,e.clientY)};},true);
 host.addEventListener('pointerup',e=>{const start=down;down=null;if(!start||start.id!==e.pointerId||Math.hypot(e.clientX-start.x,e.clientY-start.y)>9)return;let id=pickAt(e.clientX,e.clientY)||start.object;
  if(!id)for(const radius of [4,8,12]){for(const [dx,dy] of [[-radius,0],[radius,0],[0,-radius],[0,radius],[-radius,-radius],[radius,-radius],[-radius,radius],[radius,radius]]){id=pickAt(e.clientX+dx,e.clientY+dy);if(id)break;}if(id)break;}
  if(id){focus(id);root.dataset.pickRevision=String(Number(root.dataset.pickRevision||0)+1);}
 },true);
 host.addEventListener('pointercancel',()=>down=null,true);
 const tiles=root.querySelector('#lab-object-list'),image=root.querySelector('#lab-pca-image');
 let pcaVisible=false;
 function syncPca(){if(pcaPlaying&&pcaVisible&&!coverObscuresContent()&&!document.hidden)image.play().catch(()=>{});else image.pause();}
 function showPca(){const demo=demos.find(d=>d.id===zooId);if(image.dataset.src!==demo.src){image.dataset.src=demo.src;image.poster=demo.poster;image.src=demo.src;}syncPca();image.setAttribute('aria-label',`${demo.name}: projected PCA keypoints and reconstructed surface`);root.querySelector('#lab-pca-play').textContent=pcaPlaying?'Pause':'Play';tiles.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.object===zooId)));root.dataset.pcaObject=zooId;}
 function fill(){tiles.replaceChildren();for(const object of catalog.filter(o=>family==='all'||o.family===family)){const b=document.createElement('button');b.type='button';b.dataset.object=object.id;b.setAttribute('aria-label',`Play ${object.name} PCA animation`);b.innerHTML=`<img loading="lazy" decoding="async" src="${object.thumbnail}" alt="" width="200" height="160"><span>${object.name}</span>`;b.addEventListener('click',()=>{zooId=object.id;pcaPlaying=true;showPca();});tiles.append(b);}showPca();}
 root.querySelectorAll('[data-lab-family]').forEach(b=>b.addEventListener('click',()=>{family=b.dataset.labFamily;root.querySelectorAll('[data-lab-family]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));fill();}));
 root.querySelector('#lab-pca-play').addEventListener('click',()=>{pcaPlaying=!pcaPlaying;showPca();});fill();
 if(updateGuide){
  stage.native.updateMatrixWorld(true);
  focus('cabinet','guide');
 }
 stage.render();root.querySelector('.lab-loading').hidden=true;root.dataset.ready='true';root.dataset.objectCount=String(instances.size);
 const refine=entries.filter(([id])=>starter.has(id)).map(([id])=>instances.get(id));
 let refinement;
 function refineWhenVisible(){
  if(!visible||!refine.length||refinement||coverObscuresContent())return;
  refinement=setTimeout(async()=>{
   if(visible&&!coverObscuresContent()&&!document.hidden)await refine.shift().upgrade('low').catch(()=>{});
   refinement=null;
   if(!document.hidden)refineWhenVisible();
  },1500);
 }
 new IntersectionObserver(entries=>{visible=entries.at(-1).isIntersecting;refineWhenVisible();}).observe(host);
 new IntersectionObserver(([e])=>{pcaVisible=e.isIntersecting;syncPca();}).observe(image);
 onCoverVisibilityChange(()=>{syncPca();refineWhenVisible();});
 document.addEventListener('visibilitychange',()=>{syncPca();refineWhenVisible();});
 function tick(now){
  requestAnimationFrame(tick);
  const elapsed=(now-last)/1000,dt=Math.min(elapsed,.05);last=now;
  if(!visible||coverObscuresContent()||document.hidden)return;
  time+=dt;
  if(playing&&Math.floor(time*15)!==Math.floor((time-dt)*15))instances.forEach(o=>o.animate(time));
  if(updateGuide&&root.hasAttribute('data-preview'))updateGuide(Math.min(elapsed,.4),instances.get('cabinet'),stage,focus);
  const focused=instances.get(selected);if(focused&&root.dataset.poseFrame!==String(focused.frameIndex))syncPose();
  cameraFocus.update(now);
  handFields.left.update();handFields.right.update();
  objectOverlay.update(!!focused);handOverlay.update(!!robots[selected]);stage.render();
 }requestAnimationFrame(tick);
}
