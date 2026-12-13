import {THREE,resource,geometry,material,createStage,NativeHand,quaternion,loadHand} from './lab-scene.js?v=20261201-split-rigs';
import {mountGradientReplay} from './gradient-embedding.js';
import {replayPath} from './workbench-data.js';
const objects=[['mug','Cup'],['duck','Duck'],['dumbbell','Dumbbell'],['bottle','Bottle'],['apple','Apple']];
const names={xhand:'XHand',allegro:'Allegro',sharpa:'Sharpa'};
const displayedHands = ['xhand', 'sharpa'];
function propMesh(parts){
 const group=new THREE.Group();
 for(const part of parts){const s=part.size;let g;
  if(part.visible===false)continue;
  if(part.type==='box')g=new THREE.BoxGeometry(s[0]*2,s[1]*2,s[2]*2);
  else if(part.type==='cylinder')g=new THREE.CylinderGeometry(s[0],s[0],s[1]*2,40).rotateX(Math.PI/2);
  else if(part.type==='capsule')g=new THREE.CapsuleGeometry(s[0],s[1]*2,6,12).rotateX(Math.PI/2);
  else{g=new THREE.SphereGeometry(1,32,24);g.scale(s[0],s[1]||s[0],s[2]||s[0]);}
  const mesh=new THREE.Mesh(g,material(part.color));mesh.position.fromArray(part.pos);mesh.quaternion.copy(quaternion(part.quat));mesh.castShadow=true;mesh.receiveShadow=true;group.add(mesh);
 }
 return group;
}
function dispose(group){group?.traverse(o=>{o.geometry?.dispose();if(o.material)for(const m of Array.isArray(o.material)?o.material:[o.material])m.dispose();});group?.removeFromParent();}
export async function mountGraspLab({capture=false}={}){
 const root=document.querySelector('#grasp-lab'),$=s=>root.querySelector(s),stage=createStage($('#grasp-canvas'),{compact:true});
 const armRequest=resource('./lab/arm.json');
 const armData=capture?await armRequest:(await Promise.all([armRequest,loadHand('xhand'),resource(replayPath('xhand','mug'))]))[0];
 const arm=new NativeHand(armData);arm.root.position.fromArray(armData.mount.pos);arm.root.quaternion.copy(quaternion(armData.mount.quat));stage.native.add(arm.root);
 const experiment=new THREE.Group();stage.native.add(experiment);
 const points=new THREE.Points(new THREE.BufferGeometry(),new THREE.PointsMaterial({color:0x58aab5,size:.008,sizeAttenuation:true,depthTest:false,depthWrite:false,transparent:true,opacity:.9}));points.frustumCulled=false;points.renderOrder=20;stage.scene.add(points);
 let kind='xhand',object='mug',hand=null,prop=null,data=null,selection=0,time=0,last=0,visible=false,playing=true;
 const motion=matchMedia('(prefers-reduced-motion: reduce)');
 const flow=root.querySelector('#gradient-flow');
 const gradient=!capture && flow ? mountGradientReplay(flow,{
  pause:()=>setPlaying(false), toggle:()=>setPlaying(!playing), seek
 }) : null;
 const phaseNames=['Approach','Close & optimize','Lift','Hold & shake'];
 function sync(){
  $('#grasp-play').textContent=playing?'Pause':'Play';
  for(const el of [$('#grasp-play'),$('#grasp-restart'),$('#grasp-timeline')]) el.disabled=!data;
  flow?.classList.toggle('is-paused',!visible||!playing);
  gradient?.setPlaying(playing);
 }
 function setPlaying(on){if(data){playing=on;sync();}}
 function seek(seconds){if(data){time=THREE.MathUtils.clamp(seconds,0,data.duration);setPlaying(false);showFrame();}}
 const jointColors=['#8b6bb1','#438f91','#c88c42','#5e80b5','#b76b7c'];
 let chartJoints=[];
 function setupCharts(){
  const targets=kind==='xhand'?['thumb_bend_joint','index_joint1','mid_joint1','ring_joint1','pinky_joint1']:kind==='allegro'?['thj1','ffj1','mfj1','rfj1']:['right_thumb_CMC_FE','right_index_MCP_FE','right_middle_MCP_FE','right_ring_MCP_FE','right_pinky_MCP_FE'];
  const labels=kind==='sharpa'?['Thumb CMC','Index MCP','Middle MCP','Ring MCP','Little MCP']:kind==='allegro'?['Thumb J1','Index J1','Middle J1','Ring J1']:['Thumb bend','Index base','Middle base','Ring base','Little base'];
  chartJoints=targets.map((suffix,i)=>({index:hand.joints.findIndex(j=>j.name.endsWith(suffix)),label:labels[i],color:jointColors[i]})).filter(j=>j.index>=0);
  $('#grasp-joint-legend').innerHTML=chartJoints.map(j=>`<li title="${hand.joints[j.index].name}"><i style="background:${j.color}"></i><span>${j.label}</span></li>`).join('');
 }
 function plotAxes(width,yMin,yMax,ticks,yTitle){
  const left=40,right=width-12,top=17,bottom=112,x=t=>left+(right-left)*t/8,y=v=>bottom-(bottom-top)*(v-yMin)/(yMax-yMin);
  const number=v=>Math.abs(v)<.00001?'0':yMax<1?v.toFixed(2):yMax<10?v.toFixed(1):String(Math.round(v));
  let markup=ticks.map(v=>`<line class="chart-grid" x1="${left}" x2="${right}" y1="${y(v)}" y2="${y(v)}"/><text class="chart-tick" x="${left-7}" y="${y(v)+3}" text-anchor="end">${number(v)}</text>`).join('');
  markup+=`<path class="chart-axis" d="M${left} ${top}V${bottom}H${right}"/>`;
  markup+=[0,2,4,6,8].map(t=>`<line class="chart-axis" x1="${x(t)}" x2="${x(t)}" y1="${bottom}" y2="${bottom+4}"/><text class="chart-tick" x="${x(t)}" y="${bottom+16}" text-anchor="middle">${t}</text>`).join('');
  markup+=`<text class="chart-label" x="${(left+right)/2}" y="144" text-anchor="middle">Time (s)</text><text class="chart-label" x="${left}" y="10">${yTitle}</text>`;
  return {markup,x,y};
 }
 function drawCharts(index){
  const n=data.jointNames.length,frames=data.frames.slice(0,index+1),stride=Math.max(1,Math.floor(frames.length/100)),sample=frames.filter((_,i)=>i%stride===0);if(sample.at(-1)!==frames.at(-1))sample.push(frames.at(-1));
  const chartWidth=Math.max(180,$('#grasp-loss').clientWidth);
  for(const chart of [$('#grasp-joints'),$('#grasp-loss')])chart.setAttribute('viewBox',`0 0 ${chartWidth} 148`);
  const peak=Math.max(...data.frames.map(f=>f[n+16]),.01),unit=10**Math.floor(Math.log10(peak)),maximum=Math.ceil(peak/unit)*unit;
  const lossAxes=plotAxes(chartWidth,0,maximum,[0,maximum/2,maximum],'Loss');
  $('#grasp-loss').innerHTML=lossAxes.markup+`<polyline points="${sample.map(f=>`${lossAxes.x(f[0])},${lossAxes.y(f[n+16])}`).join(' ')}" fill="none" stroke="#9970b9" stroke-width="2"/>`;
  const axes=plotAxes(chartWidth,-20,120,[0,60,120],'Angle (°)');
  $('#grasp-joints').innerHTML=axes.markup+chartJoints.map(j=>`<polyline points="${sample.map(f=>`${axes.x(f[0])},${axes.y(f[1+j.index]*180/Math.PI)}`).join(' ')}" fill="none" stroke="${j.color}" stroke-width="1.7"/>`).join('');
  $('#grasp-loss-value').textContent=data.frames[index][n+16].toFixed(3);
 }
 function showFrame(){if(!data||!hand)return;const n=data.jointNames.length,index=Math.min(data.frames.length-1,Math.floor(time*data.fps+1e-8)),a=data.frames[index],b=data.frames[Math.min(index+1,data.frames.length-1)],alpha=gradient && a[n+11]<2 ? 0 : THREE.MathUtils.clamp(time*data.fps-index,0,1);const values=(start,count)=>a.slice(start,start+count).map((v,i)=>THREE.MathUtils.lerp(v,b[start+i],alpha));
  hand.set(values(1,n));hand.root.position.fromArray(values(n+1,3));hand.root.quaternion.copy(quaternion(a.slice(n+12,n+16))).slerp(quaternion(b.slice(n+12,n+16)),alpha);
  prop.position.fromArray(values(n+4,3));prop.quaternion.copy(quaternion(a.slice(n+7,n+11))).slerp(quaternion(b.slice(n+7,n+11)),alpha);arm.set(values(n+17,7));
  if(capture)return;
  const keypoints=hand.points().flatMap(p=>p.toArray());points.geometry.setAttribute('position',new THREE.Float32BufferAttribute(keypoints,3));
  $('#grasp-iteration').textContent=phaseNames[a[n+11]];$('#grasp-timeline').value=String(Math.min(time,8));root.dataset.phase=phaseNames[a[n+11]];root.dataset.time=time.toFixed(2);root.dataset.objectHeight=String(a[n+6]);
  gradient?.update(index,time);
  if(root._chartIndex!==index){drawCharts(index);root._chartIndex=index;}
 }
 async function choose(){const token=++selection;playing=false;data=null;$('#grasp-loading').hidden=false;$('#grasp-loading').textContent='Loading grasp…';sync();
  const objectName=objects.find(o=>o[0]===object)[1];
  const fieldLoad=gradient?.choose(kind,object,names[kind],objectName);
  try{const [replay,handData]=await Promise.all([resource(replayPath(kind,object)),loadHand(kind),fieldLoad]);if(token!==selection)return;
   const objectMesh=replay.objectMesh?await resource(`./lab/${replay.objectMesh}`):null;if(token!==selection)return;
   dispose(hand?.root);dispose(prop);hand=new NativeHand(handData);hand.root.traverse(o=>{if(o.isMesh&&kind!=='sharpa')o.material.color.set(kind==='xhand'?0x343b44:kind==='allegro'?0x42484c:0x78838c);});experiment.add(hand.root);prop=propMesh(replay.parts);experiment.add(prop);
   // A continuous cup rim and handle cover the same compound collision surface.
   if(object==='mug'){
    dispose(prop);prop=new THREE.Group();const color=0x629cc2,base=replay.parts[0],wall=replay.parts[1],radius=base.size[0],bottom=base.pos[2]-base.size[1],top=wall.size[2],inner=radius-2*wall.size[0];
    const profile=[[0,bottom],[radius,bottom],[radius,top],[inner,top],[inner,bottom+2*base.size[1]],[0,bottom+2*base.size[1]]].map(p=>new THREE.Vector2(...p));
    const body=new THREE.Mesh(new THREE.LatheGeometry(profile,64).rotateX(Math.PI/2),material(color));body.castShadow=true;body.receiveShadow=true;prop.add(body);
    const handleParts=replay.parts.slice(25),curve=new THREE.CatmullRomCurve3(handleParts.map(p=>new THREE.Vector3(...p.pos)));const handle=new THREE.Mesh(new THREE.TubeGeometry(curve,64,handleParts[0].size[0],12,false),material(color));handle.castShadow=true;prop.add(handle);experiment.add(prop);
   }
   if(objectMesh){const mesh=new THREE.Mesh(geometry(objectMesh),material(objectMesh.color));mesh.castShadow=true;mesh.receiveShadow=true;prop.add(mesh);}
   else if(object==='duck'){const scale=replay.physics.scale||1,head=replay.parts[1];for(const y of [-.018,.018]){const eye=new THREE.Mesh(new THREE.SphereGeometry(.0026*scale,12,10),material(0x262d30));eye.position.set(.012*scale,y*scale,.012*scale).applyQuaternion(quaternion(head.quat)).add(new THREE.Vector3(...head.pos));prop.add(eye);}}
   data=replay;setupCharts();experiment.position.fromArray(data.sceneOffset);experiment.quaternion.copy(quaternion(data.sceneQuaternion));time=0;playing=capture||!motion.matches;root._chartIndex=-1;root.dataset.hand=kind;root.dataset.object=object;root.dataset.physicsValidated=String(data.physics.success);root.dataset.minimumLift=String(data.physics.lift_min);
   $('#grasp-scene-title').textContent=`${names[kind]} · ${objects.find(o=>o[0]===object)[1]}`;
   const center=new THREE.Vector3(data.sceneOffset[0],.93,-data.sceneOffset[1]);
   const view=object==='dumbbell'?[-.70,.34,-.32]:[-.48,.32,-.62];
   stage.controls.target.copy(center);stage.camera.position.copy(center).add(new THREE.Vector3(...view));stage.controls.update();$('#grasp-loading').hidden=true;showFrame();sync();
  }catch(error){if(token!==selection)return;if(capture)throw error;gradient?.unavailable();$('#grasp-loading').textContent='This replay could not be loaded. Select another object or retry.';console.error(error);}
 }
 if(capture){
  stage.renderer.shadowMap.enabled=false;
  return {
   async select(handId,objectId){kind=handId;object=objectId;await choose();},
   frame(seconds){time=seconds;showFrame();stage.render();return stage.renderer.domElement.toDataURL('image/jpeg',.94);}
  };
 }
 for(const [id,name] of objects){const b=document.createElement('button');b.type='button';b.dataset.object=id;b.textContent=name;b.setAttribute('aria-pressed',String(id===object));b.addEventListener('click',()=>{object=id;$('#grasp-objects').querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));choose();});$('#grasp-objects').append(b);}
 for (const id of displayedHands) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.hand = id;
  button.textContent = names[id];
  button.setAttribute('aria-pressed', String(id === kind));
  button.addEventListener('click', () => {
   kind = id;
   $('#grasp-hands').querySelectorAll('button').forEach(other => {
    other.setAttribute('aria-pressed', String(other === button));
   });
   choose();
  });
  $('#grasp-hands').append(button);
 }
 $('#grasp-play').addEventListener('click',()=>setPlaying(!playing));
 $('#grasp-restart').addEventListener('click',()=>{seek(0);setPlaying(true);});
 $('#grasp-timeline').addEventListener('input',e=>seek(Number(e.target.value)));
 motion.addEventListener('change',()=>setPlaying(!motion.matches));
 await choose();root.dataset.ready='true';new IntersectionObserver(([e])=>{visible=e.isIntersecting;sync();}).observe(root);
 new ResizeObserver(()=>{if(data)drawCharts(Math.min(data.frames.length-1,Math.floor(time*data.fps+1e-8)));}).observe($('.grasp-charts'));
 function tick(now){requestAnimationFrame(tick);const dt=Math.min((now-last)/1000,.05);last=now;if(!visible||document.hidden)return;if(playing){time+=dt;if(time>8.8)time=0;}showFrame();stage.render();}requestAnimationFrame(tick);
}
