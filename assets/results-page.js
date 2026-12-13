const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const table=(caption,headers,rows)=>`<div class="table-scroll" role="region" tabindex="0" aria-label="${esc(caption)}"><table><caption>${caption}</caption><thead><tr>${headers.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr class="${/Ours \(shared\)|WorldString \(Ours\)|Full/.test(r.name)?'highlight-row':''}"><th scope="row">${esc(r.name)}</th>${r.values.map(v=>`<td>${v==='/'?'—':esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
export async function mountResults(){
 const root = document.querySelector('#detailed-results');
 const families = [{name:'Articulated',bounds:[0,8],protocol:'100 articulated objects · held-out configurations'},{name:'Skinned',bounds:[8,15],protocol:'70 skinned objects · unseen identities'},{name:'Skinned (SMPL)',bounds:[15,17],protocol:'Human bodies'},{name:'Soft',bounds:[17,26],protocol:'30 soft objects · held-out configurations'}];
 try {
  const response = await fetch('assets/research/paper-results.json');
  if (!response.ok) throw new Error('Paper results could not load');
  mountDetailedTables(root, await response.json(), families);
 } catch (error) {
  root.innerHTML = '<p role="alert">Results could not load. Please refresh.</p>';
  console.error(error);
 } finally {
  root.setAttribute('aria-busy', 'false');
 }
}

function mountDetailedTables(root, data, families) {
 const reconstructionNote = 'Occupancy precision, recall and F1 in %; SDF MAE and Chamfer distance (CD) in voxels on a 256³ grid; normal error in degrees. — : not applicable. Per-object models are trained separately for each object; the shared model covers the whole family.';
 const realNote = 'Success rate (%), 13 trials per object and split. ID: within the 8 × 8 cm training square. OOD: outside it, within a concentric 24 × 24 cm square. WorldString and the simulator-trained policies use motion-capture states; ACT and π0.5 use RGB-D observations.';
 const objects = ['Duck','Piggy bank','Trophy','Apple'];
 const subtableLetters = 'abcd';
 const groups = [
  {
   id: 'reconstruction', anchor: 'reconstruction', label: 'Reconstruction',
   tables: families.map((f,i) => ({
    label: f.name,
    html: table(`Table 1${subtableLetters[i]} · ${f.name} · ${f.protocol}`, ['Method','Precision ↑','Recall ↑','F1 ↑','SDF MAE ↓','SDF CD ↓','Normal error (°) ↓','Parameters'], data['multi-head-results'].slice(...f.bounds)),
    note: reconstructionNote
   }))
  },
  {
   id: 'grasp', anchor: 'grasp-optimization', label: 'Grasp optimization',
   tables: [
    {label: 'Common protocol', html: table('Table 2 · Common-protocol comparison · same loss, optimizer, initializations and budget · 90 trials per object', ['Method','GT loss ↓','Penetration (mm) ↓','Success (%) ↑','Latency (s) ↓'], data['grasp-common']), note: 'Averaged over duck, piggy bank, trophy and apple. Loss is evaluated on ground-truth geometry; latency is the mean optimization time per generated trajectory.'},
    ...objects.map((name,i) => ({
     label: name,
     html: table(`Table 3${subtableLetters[i]} · System-level comparison · ${name}`, ['Method','GT loss ↓','Penetration (mm) ↓','Success (%) ↑','Latency (s) ↓'], data['grasp-system'].map(r => ({name:r.name,values:r.values.slice(i*4,i*4+4)}))),
     note: 'Each method keeps its own objective and optimizer; an independent ground-truth geometry loss scores the final grasps. Success is simulated: the hand lifts the object and maintains a stable hold.'
    }))
   ]
  },
  {
   id: 'real', anchor: 'real-world-transfer', label: 'Real robot',
   tables: ['In-distribution','Out-of-distribution'].map((name,i) => ({
    label: name,
    html: table(`Table 4${subtableLetters[i]} · ${name}`, ['Method','Duck ↑','Piggy bank ↑','Trophy ↑','Apple ↑','Mean ↑'], data['real-world-results'].map(r => {const v=r.values.filter((_,j)=>j%2===i);return {name:r.name,values:[...v,(v.reduce((a,x)=>a+Number(x),0)/v.length).toFixed(2)]};})),
    note: realNote
   }))
  },
  {
   id: 'ablations', anchor: 'ablations', label: 'Ablations', tables: [
    {label: 'Architecture', html: table('Table 5a · Architecture · macro average over seven datasets', ['Variant','IoU ↑','F1 ↑'], data['architecture-ablation'])},
    {label: 'Object token', html: table('Table 5b · Object conditioning · ten articulated objects', ['Conditioning','F1 ↑'], data['shape-code-ablation'])},
    {label: 'Geometry supervision', html: table('Table 5c · Cumulative geometry supervision · 100 articulated objects', ['Stage','F1 ↑','SDF MAE ↓','Normal error (°) ↓'], data['training-stage-ablation']), note: 'Adding normal supervision after SDF training reduces normal error from 49.11° to 18.53° while also improving occupancy and SDF accuracy.'},
    {label: 'Grasp training', html: table('Table 5d · Derivatives that guide action · 360 trials each', ['Variant','Success (%) ↑'], data['grasp-training-ablation']), note: 'A: SDF head on a frozen occupancy backbone. B: joint SDF/backbone training with refinements. C: B with normal supervision. For C, hand-configuration gradients have cosine similarity 0.940–0.985 to ground-truth geometry gradients.'}
   ]
  }
 ];
 const button = (id,panel,label,selected) => `<button type="button" id="${id}" role="tab" aria-controls="${panel}" aria-selected="${selected}" tabindex="${selected?0:-1}">${esc(label)}</button>`;
 root.innerHTML = `<div class="table-tabs" role="tablist" aria-label="Experiment category">${groups.map((g,i)=>button('table-tab-'+g.id,g.anchor,g.label,i===0)).join('')}</div>` + groups.map((g,i) => `
  <div class="table-category" id="${g.anchor}" role="tabpanel" aria-labelledby="table-tab-${g.id}" ${i?'hidden':''}>
   <div class="table-subtabs" role="tablist" aria-label="${g.label} tables">${g.tables.map((t,j)=>button('table-tab-'+g.id+'-'+j,'table-pane-'+g.id+'-'+j,t.label,j===0)).join('')}</div>
   ${g.tables.map((t,j)=>`<div class="table-pane" id="table-pane-${g.id}-${j}" role="tabpanel" aria-labelledby="table-tab-${g.id}-${j}" tabindex="0" ${j?'hidden':''}>${t.html}${t.note?`<p class="protocol">${t.note}</p>`:''}</div>`).join('')}
  </div>`).join('');
 root.querySelectorAll('[role="tablist"]').forEach(list => {
  const buttons = [...list.querySelectorAll(':scope > [role="tab"]')];
  function select(index, focus=false, updateURL=true) {
   buttons.forEach((button,i) => {
    button.setAttribute('aria-selected',String(i===index));
    button.tabIndex = i===index ? 0 : -1;
    root.querySelector('#'+button.getAttribute('aria-controls')).hidden = i!==index;
   });
   if (list.classList.contains('table-tabs') && updateURL) {
    const url = new URL(location.href);
    url.hash = groups[index].anchor;
    history.replaceState(null, '', url);
   }
   if (focus) buttons[index].focus();
  }
  if (list.classList.contains('table-tabs')) {
   const openLinkedTable = () => {
    const index = groups.findIndex(group => group.anchor === location.hash.slice(1));
    select(index < 0 ? 0 : index, false, false);
   };
   openLinkedTable();
   window.addEventListener('hashchange', openLinkedTable);
  }
  buttons.forEach((button,index) => {
   button.addEventListener('click',()=>select(index));
   button.addEventListener('keydown',event=>{
    const next = {ArrowRight:(index+1)%buttons.length,ArrowLeft:(index+buttons.length-1)%buttons.length,Home:0,End:buttons.length-1}[event.key];
    if (next===undefined) return;
    event.preventDefault();
    select(next,true);
   });
  });
 });
}
