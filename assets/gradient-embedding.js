import {decodeEmbeddingTrace, embeddingFrame, embeddingRanges, networkGradientColors, projectNativeHand} from './embedding-data.js';

const palette = [[79,61,149],[43,127,190],[53,177,155],[96,184,121],[243,207,83],[239,147,60],[217,78,71]];
const networkPalette = [[206,197,235],[116,108,195],[199,62,137]];
const centers = {mug:[35,45], duck:[43,51], dumbbell:[41,42], bottle:[40,49], apple:[40,47]};
const labels = {gradient:'∂L/∂E', delta:'ΔE', embedding:'E'};

function ramp(colors) {
  return Array.from({length:256}, (_, i) => {
    const x=i*(colors.length-1)/255, k=Math.min(colors.length-2,Math.floor(x));
    return colors[k].map((v,j)=>Math.round(v+(colors[k+1][j]-v)*(x-k)));
  });
}
const heat=ramp(palette), neural=ramp(networkPalette);
const shade=(table,value)=>table[Math.round(255*Math.max(0,Math.min(1,value)))];
const rgb=values=>`rgb(${values.join(',')})`;

async function loadPair(hand, object, signal) {
  const url = new URL(`./lab/embedding/pairs/${hand}-${object}.json`, import.meta.url);
  const response = await fetch(url,{signal});
  if (!response.ok) throw Error(`Missing field record for ${hand} / ${object}`);
  const manifest = await response.json();
  if (manifest.schema !== 'ws-replay-fields-v1' || manifest.hand !== hand || manifest.object !== object) throw Error('Mismatched field record');
  const binary = await fetch(new URL(manifest.binary,url),{signal});
  if (!binary.ok) throw Error('Missing field tensors');
  const buffer = await new Response(binary.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const data = decodeEmbeddingTrace(manifest,buffer);
  return {data,ranges:embeddingRanges(data),networks:networkGradientColors(data),projection:projectNativeHand(data)};
}

export function mountGradientReplay(root, playback) {
  const $=selector=>root.querySelector(selector);
  const svg=$('.grasp-gradient'), handGroup=$('#gradient-native-hand'), rowGroup=$('#gradient-row-labels');
  const canvas=$('#gradient-heatmap'), ctx=canvas.getContext('2d'), detail=$('#gradient-embedding-detail');
  const timeline=$('#gradient-replay-time'), toggle=$('#gradient-replay-toggle');
  const step=$('#gradient-replay-step'), loss=$('#gradient-recorded-loss');
  const modes=[...root.querySelectorAll('[data-embedding-mode]')];
  const networkNodes=[...root.querySelectorAll('.gradient-neural')].map(net=>[...net.querySelectorAll('circle')]);
  let record, request, mode='gradient', frame=-1, points=[], lines=[], swatches=[], hits=[];
  let inspected=null, values, raster, keypointCount=0, held=false;
  const recent = new Map();

  function node(tag, attrs, parent) {
    const element=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for (const [name,value] of Object.entries(attrs)) element.setAttribute(name,value);
    parent.append(element);
    return element;
  }
  function selectRow(row) {
    points.forEach((p,i)=>p.classList.toggle('is-highlighted',i===row));
    hits.forEach((hit,i)=>hit.classList.toggle('is-highlighted',i===row));
  }
  function describe() {
    if (!record) return;
    if (!inspected) {detail.textContent=`${keypointCount} keypoints · 128 channels`;return;}
    const {row,column}=inspected, name=record.data.manifest.keypoint_names[row];
    detail.textContent=column===undefined ? `KP ${row} · ${name}` :
      `KP ${row} · ${name} · channel ${column} · ${labels[mode]} = ${values[row*128+column].toPrecision(5)}`;
  }
  function build(handName, objectName) {
    const {manifest}=record.data;
    keypointCount=manifest.keypoint_names.length;
    const height=144/keypointCount;
    handGroup.replaceChildren();rowGroup.replaceChildren();hits=[];swatches=[];
    lines=manifest.edges.map(edge=>({edge,line:node('line',{class:'gradient-native-bone'},handGroup)}));
    points=manifest.keypoint_names.map((name,i)=>{
      const point=node('circle',{r:3.5,class:'gradient-native-kp','data-kp':i},handGroup);
      node('title',{},point).textContent=`KP ${i} · ${name}`;
      const y=158+i*height, group=node('g',{tabindex:0,role:'button','data-kp-row':i,'aria-label':`Inspect keypoint ${i}, ${name}`},rowGroup);
      hits.push(node('rect',{x:13,y,width:183,height,class:'gradient-row-hit'},group));
      const number=node('text',{x:26,y:y+height*.83,class:'gradient-row-number'},group);
      number.style.fontSize=`${Math.min(7.8,height*1.2)}px`;
      if(keypointCount<24 || i%2===0 || i===keypointCount-1)number.textContent=i;
      swatches.push(node('rect',{x:32,y:y+.4,width:9,height:height-.8,class:'gradient-row-swatch'},group));
      group.onpointerenter=()=>selectRow(i);group.onpointerleave=()=>selectRow(-1);
      group.onclick=()=>{playback.pause();inspected={row:i};selectRow(i);describe();};
      group.onkeydown=event=>{if(['Enter',' '].includes(event.key)){event.preventDefault();group.onclick();}};
      return point;
    });
    canvas.width=128;canvas.height=keypointCount*8;raster=ctx.createImageData(128,canvas.height);
    const [cx,cy]=centers[manifest.object];
    $('#gradient-object-icon').setAttribute('href',`#gradient-icon-${manifest.object}`);
    const center=$('#gradient-object-center');
    center.setAttribute('cx',cx);center.setAttribute('cy',cy);
    center.replaceChildren();node('title',{},center).textContent=`${objectName} · fixed object keypoint, colored by gradient magnitude`;
    $('#gradient-hand-label').textContent=`${handName} · ${keypointCount} KP`;
    svg.setAttribute('aria-label',`${handName} and ${objectName}. Recorded field gradients at the selected hand pose.`);
    root.dataset.hand=manifest.hand;root.dataset.object=manifest.object;
    describe();
  }
  function paint() {
    const {data,ranges,networks,projection}=record, range=ranges[mode];
    values=embeddingFrame(data,mode,frame);
    // Compress the signed color scale once per recording so that the much
    // smaller gradients near contact stay legible. Inspection uses raw floats.
    const colorSpan=Math.asinh(range.limit/range.knee);
    const rowSpan=Math.asinh(range.rowMax/range.knee);
    for(let row=0;row<keypointCount;row++) {
      let sum=0;
      for(let col=0;col<128;col++) {
        const value=values[row*128+col];sum+=value*value;
        const c=shade(heat,.5+.5*Math.asinh(value/range.knee)/colorSpan);
        for(let dy=0;dy<7;dy++){
          const off=((row*8+dy)*128+col)*4;
          raster.data[off]=c[0];raster.data[off+1]=c[1];raster.data[off+2]=c[2];raster.data[off+3]=255;
        }
      }
      const fill=rgb(shade(heat,Math.asinh(Math.sqrt(sum/128)/range.knee)/rowSpan));
      swatches[row].style.fill=fill;points[row].style.fill=fill;
      const [x,y]=projection[frame*keypointCount+row];
      points[row].setAttribute('cx',x);points[row].setAttribute('cy',y);
    }
    ctx.putImageData(raster,0,0);
    for(const {edge:[a,b],line} of lines) {
      const start=projection[frame*keypointCount+a], end=projection[frame*keypointCount+b];
      line.setAttribute('x1',start[0]);line.setAttribute('y1',start[1]);line.setAttribute('x2',end[0]);line.setAttribute('y2',end[1]);
    }
    $('#gradient-matrix-caption').textContent=`${labels[mode]} · ${keypointCount} × 128`;
    canvas.setAttribute('aria-label',`${labels[mode]}, ${keypointCount} keypoints by 128 channels at ${data.manifest.rows[frame].time.toFixed(2)} seconds`);
    for(let n=0;n<2;n++){
      const net=networks[n];
      networkNodes[n].forEach((circle,i)=>circle.style.fill=rgb(shade(neural,Math.sqrt(net.bins[frame][i]/net.limit))));
    }
    $('#gradient-object-center').style.fill=rgb(shade(heat,networks[1].magnitudes[frame]/networks[1].magnitudeMax));
    loss.textContent=`Field loss ${data.manifest.rows[frame].loss.toFixed(2)}`;
    $('.gradient-color-legend').title=`Fixed asinh color scale ±${range.limit.toPrecision(4)} (99th percentile)`;
    root.dataset.embeddingFrame=String(frame);root.dataset.embeddingMode=mode;
    if(inspected)describe();
  }

  function inspect(event) {
    if(!record || !values)return;
    const b=canvas.getBoundingClientRect();
    const row=Math.max(0,Math.min(keypointCount-1,Math.floor((event.clientY-b.top)/b.height*keypointCount)));
    const column=Math.max(0,Math.min(127,Math.floor((event.clientX-b.left)/b.width*128)));
    inspected={row,column};selectRow(row);describe();
  }
  canvas.onpointermove=inspect;
  canvas.onpointerdown=event=>{if(record){playback.pause();inspect(event);}};
  canvas.onpointerleave=()=>{inspected=null;selectRow(-1);describe();};
  for(const button of modes)button.onclick=()=>{
    if(!record)return;
    mode=button.dataset.embeddingMode;
    modes.forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
    if(frame>=0)paint();
  };
  toggle.onclick=()=>playback.toggle();
  timeline.oninput=()=>playback.seek(Number(timeline.value));

  return {
    async choose(hand,object,handName,objectName) {
      request?.abort();const controller=new AbortController();request=controller;
      record=null;frame=-1;values=null;inspected=null;timeline.value=0;
      root.dataset.embeddingReady='loading';delete root.dataset.hand;delete root.dataset.object;delete root.dataset.embeddingFrame;
      detail.textContent='';loss.textContent='';step.textContent=`${handName} · ${objectName}`;
      [timeline,toggle,...modes].forEach(el=>el.disabled=true);
      const key=`${hand}-${object}`;
      try {
        const next=recent.get(key) ?? await loadPair(hand,object,controller.signal);
        if(controller!==request)return;
        recent.delete(key);recent.set(key,next);
        if(recent.size>2)recent.delete(recent.keys().next().value);
        record=next;build(handName,objectName);
      } catch(error) {
        if(controller!==request)return;
        root.dataset.embeddingReady='error';step.textContent='Field record unavailable';
        detail.textContent=`Select ${handName} · ${objectName} again to retry.`;
        console.error('Could not load grasp field gradients',error);
      }
    },
    unavailable() {
      request?.abort();request=null;record=null;root.dataset.embeddingReady='error';
      step.textContent='Grasp replay unavailable';loss.textContent='';detail.textContent='';
      [timeline,toggle,...modes].forEach(el=>el.disabled=true);
    },
    update(index,time) {
      if(!record)return;
      if(frame<0){
        root.dataset.embeddingReady='true';
        [timeline,toggle,...modes].forEach(el=>el.disabled=false);
      }
      const last=record.data.manifest.frames-1, next=Math.min(index,last);
      const hold=index>last;
      if(next!==frame || hold!==held){
        held=hold;frame=next;paint();
        step.textContent=`${record.data.manifest.rows[frame].time.toFixed(2)} s${held?' · held':''}`;
        root.dataset.held=String(held);
      }
      timeline.value=String(Math.min(Number(timeline.max),time));
    },
    setPlaying(on) {
      toggle.textContent=on?'Pause':'Play';
      toggle.setAttribute('aria-label',`${on?'Pause':'Play'} synchronized grasp replay`);
      root.dataset.embeddingPlayback=on?'playing':'paused';
    },
  };
}
