import {THREE} from './lab-scene.js';

const clamp = THREE.MathUtils.clamp;
const direction = new THREE.Vector2();

// Bind each cross-section of the reconstructed rope to a short inextensible chain.
function rope(rest, out) {
  const segments = 20;
  const home = [], chain = [], bindings = [];
  let lo=Infinity, hi=-Infinity;
  for(let i=0;i<rest.length;i+=3){lo=Math.min(lo,rest[i]);hi=Math.max(hi,rest[i]);}
  const step=(hi-lo)/segments;
  for(let j=0;j<=segments;j++){
    const x=lo+j*step;
    let sum=0, count=0;
    for(let i=0;i<rest.length;i+=3)if(Math.abs(rest[i]-x)<=step*.65){sum+=rest[i+1];count++;}
    home.push(new THREE.Vector2(x,sum/count));
  }
  const lengths=home.slice(1).map((p,i)=>p.distanceTo(home[i]));
  const restAngles=lengths.map((_,i)=>Math.atan2(home[i+1].y-home[i].y,home[i+1].x-home[i].x));
  const joints=[0,segments];
  const handleVertices=joints.map(j=>{
    let best=Infinity, id=0;
    for(let i=0;i<rest.length;i+=3){
      const score=Math.hypot(rest[i]-home[j].x,rest[i+1]-home[j].y)-rest[i+2]*.3;
      if(score<best){best=score;id=i/3;}
    }
    return id;
  });
  for(let i=0;i<rest.length;i+=3){
    const j=clamp(Math.floor((rest[i]-lo)/step),0,segments-1);
    const u=clamp((rest[i]-home[j].x)/step,0,1);
    const side=rest[i+1]-THREE.MathUtils.lerp(home[j].y,home[j+1].y,u);
    bindings.push({j,u,side});
  }
  function reset(){home.forEach((p,j)=>{chain[j]=p.clone();});}
  reset();
  function move(handle,x,y){
    const pivot=joints[handle], start=chain[pivot].clone();
    // A material point stays in its object's tabletop area even after repeated drags.
    const target=new THREE.Vector2(clamp(x,-.58,.58),clamp(y,-.27,.27));
    const steps=Math.max(1,Math.ceil(start.distanceTo(target)/(.5*step)));
    for(let tick=1;tick<=steps;tick++){
      chain[pivot].lerpVectors(start,target,tick/steps);
      for(const sign of [-1,1]){
        let previousAngle=null;
        for(let j=pivot+sign;j>=0&&j<=segments;j+=sign){
          const k=Math.min(j,j-sign), anchor=chain[j-sign];
          direction.subVectors(chain[j],anchor);
          let angle=direction.lengthSq()>1e-12?Math.atan2(direction.y,direction.x):restAngles[k]+(sign<0?Math.PI:0);
          if(previousAngle!==null){
            const turn=Math.atan2(Math.sin(angle-previousAngle),Math.cos(angle-previousAngle));
            angle=previousAngle+clamp(turn,-.27,.27);
          }
          const length=lengths[k], desiredY=anchor.y+length*Math.sin(angle);
          const nextY=clamp(desiredY,-.32,.32), dy=nextY-anchor.y;
          const dx=Math.sign(Math.cos(angle))*Math.sqrt(Math.max(0,length*length-dy*dy));
          chain[j].set(anchor.x+dx,nextY);
          previousAngle=Math.atan2(dy,dx);
        }
      }
    }
    // Translate the whole chain back inside its allotted footprint without stretching segments.
    const xs=chain.map(p=>p.x);
    const dx=Math.max(0,-.61-Math.min(...xs))+Math.min(0,.61-Math.max(...xs));
    chain.forEach(p=>{p.x+=dx;});
  }
  function write(){
    const angles=lengths.map((_,j)=>Math.atan2(chain[j+1].y-chain[j].y,chain[j+1].x-chain[j].x)-restAngles[j]);
    for(let v=0;v<bindings.length;v++){
      const {j,u,side}=bindings[v], a=chain[j],b=chain[j+1],i=v*3;
      out[i]=THREE.MathUtils.lerp(a.x,b.x,u)-Math.sin(angles[j])*side;
      out[i+1]=THREE.MathUtils.lerp(a.y,b.y,u)+Math.cos(angles[j])*side;
      out[i+2]=rest[i+2];
    }
  }
  return {
    labels:['First rope end','Second rope end'], handleVertices,
    drag(i,target){
      const vertex=3*handleVertices[i], joint=chain[joints[i]];
      move(i,joint.x+target.x-out[vertex],joint.y+target.y-out[vertex+1]);
    },
    animate(t){reset();move(1,home[segments].x,home[segments].y+.18*Math.sin(t));},
    reset,write,
    state:()=>joints.map(j=>chain[j].toArray())
  };
}

// Roll the free corner about a diagonal crease. The supporting part stays on
// the desk and arc length along the lifted part is preserved as the curl increases.
function cloth(rest,out) {
  const axis=new THREE.Vector2(.78,-.63).normalize();
  const along=(x,y)=>x*axis.x+y*axis.y;
  let corner=0, maximum=-Infinity;
  for(let i=0;i<rest.length;i+=3){
    const projected=along(rest[i],rest[i+1]);
    if(projected>maximum){maximum=projected;corner=i/3;}
  }
  const reach=.54, crease=maximum-reach, limit=2.05;
  let angle=0;
  function bent(i,a,to,offset){
    const x=rest[i],y=rest[i+1],z=rest[i+2],s=Math.max(0,along(x,y)-crease);
    if(!s || a<1e-6){to[offset]=x;to[offset+1]=y;to[offset+2]=z;return;}
    const r=reach/a, theta=s/r;
    const shift=(r-z)*Math.sin(theta)-s;
    to[offset]=x+axis.x*shift;to[offset+1]=y+axis.y*shift;
    to[offset+2]=r*(1-Math.cos(theta))+z*Math.cos(theta);
  }
  const tip=[];
  return {
    labels:['Lift cloth corner'],handleVertices:[corner],
    drag(i,target){
      // Height increases monotonically over this fold. Its inverse lets the
      // same pointer movement lower the corner again, even after hitting a stop.
      let lo=0, hi=limit;
      for(let k=0;k<16;k++){
        const a=(lo+hi)/2;bent(corner*3,a,tip,0);
        if(tip[2]<target.z)lo=a;else hi=a;
      }
      angle=target.z<=rest[corner*3+2]?0:(lo+hi)/2;
    },
    write(){for(let i=0;i<rest.length;i+=3)bent(i,angle,out,i);},
    reset(){angle=0;},animate(t){angle=.85*(1-Math.cos(t));},state:()=>({angle})
  };
}

// Each handle follows an actual surface vertex. Local coordinates are Z-up;
// the bottom of the rest mesh sits on the table.
function plush(kind,rest,out){
  const sites=kind==='octopus'
    ? [['Head',0,0],['Left tentacle',-.45,0],['Right tentacle',.45,.06],
       ['Front tentacle',.04,-.43],['Back tentacle',-.04,.43]]
    : [['Left tip',-.43,.02],['Center',0,.12],['Right tip',.43,.03]];
  const handleVertices=sites.map(([,x,y])=>{
    let best=Infinity, vertex=0;
    for(let i=0;i<rest.length;i+=3){
      // Bias the closest point in plan view toward the upper surface.
      const score=(rest[i]-x)**2+(rest[i+1]-y)**2-.018*rest[i+2];
      if(score<best){best=score;vertex=i/3;}
    }
    return vertex;
  });
  const anchors=handleVertices.map(i=>new THREE.Vector3().fromArray(rest,i*3));
  const offsets=anchors.map(()=>new THREE.Vector3());
  let floor=Infinity;
  for(let i=2;i<rest.length;i+=3)floor=Math.min(floor,rest[i]);
  // End the smooth falloff before the next handle, so dragging one never
  // displaces another. Compute weights once, outside the pointer-move path.
  const weights=anchors.map(anchor=>{
    const radius=Math.min(.5,...anchors.filter(p=>p!==anchor).map(p=>anchor.distanceTo(p)));
    const values=new Float32Array(rest.length/3),p=new THREE.Vector3();
    for(let v=0;v<values.length;v++){
      const t=Math.min(1,p.fromArray(rest,3*v).distanceTo(anchor)/radius);
      values[v]=(1-t)**2*(1+2*t);
    }
    return values;
  });
  return {
    labels:sites.map(([label])=>label),handleVertices,
    drag(i,target){
      const delta=offsets[i].subVectors(target,anchors[i]).clampLength(0,.16);
      delta.z=Math.max(delta.z,(floor-anchors[i].z)*.8);
    },
    write(){
      for(let i=0;i<rest.length;i+=3){
        let dx=0,dy=0,dz=0;
        for(let j=0;j<offsets.length;j++){
          const w=weights[j][i/3],delta=offsets[j];
          dx+=delta.x*w;dy+=delta.y*w;dz+=delta.z*w;
        }
        out[i]=rest[i]+dx;out[i+1]=rest[i+1]+dy;
        out[i+2]=rest[i+2]+Math.max(dz,(floor-rest[i+2])*.8);
      }
    },
    reset(){offsets.forEach(p=>p.set(0,0,0));},
    animate(t){
      offsets.forEach((p,i)=>p.set(.035*Math.sin(1.6*t+i),0,.045*(1-Math.cos(2*t+i))));
    },
    state:()=>offsets.map(p=>p.toArray())
  };
}

export function tabletopSoft(kind,geometry){
  const attr=geometry.attributes.position;
  const rest=attr.array.slice();
  const control=kind==='rope'?rope(rest,attr.array):kind==='cloth'?cloth(rest,attr.array):plush(kind,rest,attr.array);
  function apply(){
    control.write();attr.needsUpdate=true;
    geometry.computeVertexNormals();geometry.computeBoundingBox();geometry.computeBoundingSphere();
  }
  return {
    labels:control.labels,
    handles:()=>control.handleVertices.map(i=>new THREE.Vector3().fromBufferAttribute(attr,i)),
    drag(i,p){control.drag(i,p);apply();},
    animate(t){control.animate(t);apply();},
    reset(){control.reset();apply();},state:control.state
  };
}
