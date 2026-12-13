import * as THREE from './vendor/three.module.js';

export async function loadHandField() {
  const response = await fetch(new URL('./lab/rigs/xhand-field.json.gz?v=20261203-separate-fingers', import.meta.url));
  if (!response.ok) throw new Error('Could not load XHand geometry');
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json();
}

// The field is stored in the right palm's rest frame. Each mechanical link
// has its own closed shell and carries its occupancy samples through the same pose.
export function showHandField(hand, field, left) {
  const bones = [hand.nodes[0], ...hand.joints.map(j => hand.nodes[j.body])];
  const initialPose = hand.q.slice();
  hand.set(field.home);
  hand.root.updateWorldMatrix(true, true);
  const inverseRoot = new THREE.Matrix4().copy(hand.root.matrixWorld).invert();
  const bindInverse = bones.map(b => new THREE.Matrix4().multiplyMatrices(inverseRoot, b.matrixWorld).invert());
  hand.set(initialPose);
  const matrices = bones.map(() => new THREE.Matrix4());
  const previous = [];
  hand.root.traverse(node => { if (node.isMesh) node.visible = false; });

  function layer(data, triangles) {
    const rest = new Float32Array(data.positions.length);
    for (let i=0; i<rest.length; i+=3) {
      const [x,y,z] = [data.positions[i],data.positions[i+1],data.positions[i+2]];
      rest[i]=(left?y:x)/100000; rest[i+1]=(left?-x:y)/100000; rest[i+2]=(left?-z:z)/100000;
    }
    const geometry = new THREE.BufferGeometry();
    const positions = new THREE.BufferAttribute(rest.slice(),3).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position',positions);
    let display;
    if (triangles) {
      const IndexArray = positions.count > 65535 ? Uint32Array : Uint16Array;
      const faces=IndexArray.from(data.faces);
      if (left) for (let i=0;i<faces.length;i+=3) [faces[i+1],faces[i+2]]=[faces[i+2],faces[i+1]];
      geometry.setIndex(new THREE.BufferAttribute(faces,1));
      display = new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color:0x647380,roughness:.76,metalness:.12}));
      display.castShadow=true;display.receiveShadow=true;
    } else {
      display = new THREE.Points(geometry,new THREE.PointsMaterial({color:0x365d70,size:.0028}));
    }
    display.userData.fieldDisplay=true;
    hand.root.add(display);
    return {display,rest,skin:Uint8Array.from(data.skin)};
  }

  const mesh=layer(field.surface,true), cloud=layer(field.occupancy,false);
  let mode;
  const a=new THREE.Vector3(), b=new THREE.Vector3();
  function update() {
    if (previous.length && hand.q.every((value,i)=>value===previous[i])) return;
    previous.splice(0,previous.length,...hand.q);
    hand.root.updateWorldMatrix(true,true);
    inverseRoot.copy(hand.root.matrixWorld).invert();
    bones.forEach((bone,i)=>matrices[i].multiplyMatrices(inverseRoot,bone.matrixWorld).multiply(bindInverse[i]));
    for (const {display,rest,skin} of [mesh,cloud]) {
      const geometry=display.geometry, positions=geometry.attributes.position;
      for(let i=0;i<rest.length;i+=3) {
        a.fromArray(rest,i);
        const weight=skin[i+2]/255;
        if (weight) b.copy(a).applyMatrix4(matrices[skin[i+1]]);
        a.applyMatrix4(matrices[skin[i]]);
        if (weight) a.lerp(b,weight);
        a.toArray(positions.array,i);
      }
      positions.needsUpdate=true;
      geometry.computeBoundingSphere();
      if (display.isMesh) geometry.computeVertexNormals();
    }
  }
  function setMode(next) {
    mode=next;mesh.display.visible=next==='sdf';cloud.display.visible=next==='occupancy';
  }
  setMode('sdf');update();
  return {setMode,update,get mode(){return mode;}};
}
