"""Fit native WorldString fields to the website geometry, then differentiate at the saved MuJoCo poses.

Usage (from the workspace root):
  simulator/.venv/bin/python agenticWR/assets/_dev/scripts/export-replay-fields.py
Weights and held-out diagnostics are kept under .preview; only replay tensors are served.
"""
import argparse
import gzip
import json
import sys
from pathlib import Path

import numpy as np
import torch
from torch.nn import functional as F

from replay_field_geometry import LAB, HANDS, OBJECTS, Rig, hand_samples, object_samples, replay, rotation

sys.path.insert(0, str(LAB.parents[2]))
from iclr_rebuttal.model import Architecture, SingleField

CACHE = LAB.parents[1] / '.preview' / 'replay-fields-v1'
OUTPUT = LAB / 'embedding' / 'pairs'
SEED = 1208


def tensor(x):
    return torch.as_tensor(x, dtype=torch.float32)


def fit(name):
    path = CACHE / f'{name}.pt'
    if path.exists():
        return
    rng = np.random.default_rng(SEED)
    if name in HANDS:
        xyz, sdf, kp = hand_samples(name,rng)
    else:
        xyz, sdf, kp, surface = object_samples(name,rng)
        np.save(CACHE / f'{name}-surface.npy',surface[::8])
    low, high = np.percentile(xyz.reshape(-1,3),[.05,99.95],axis=0)
    center, scale = (low+high)/2, float(max(high-low)*1.20)
    points, labels, landmarks = tensor((xyz-center)/scale), tensor(sdf/scale), tensor((kp-center)/scale)
    cfg = Architecture(keypoints=kp.shape[1],nodes=64,layers=1)
    model = SingleField(cfg,SEED)
    opt = torch.optim.AdamW(model.parameters(),lr=.0006)
    steps = 3800 if name in HANDS else 2200
    # Reserve independent points from every pose for validation.
    permutation = rng.permutation(points.shape[1])
    train, test = permutation[500:], permutation[:500]
    for step in range(steps):
        pose = rng.integers(len(points))
        idx = rng.choice(train, 384, replace=False)
        fields = model(points[pose,idx],landmarks[pose])
        target = labels[pose,idx]
        error = F.smooth_l1_loss(fields['sdf'][0],target,beta=.009)
        boundary = (target.abs()<.004).long()
        logits = fields['occupancy_logits'].reshape(-1,2)
        loss = error + .002*F.cross_entropy(logits,boundary)
        opt.zero_grad(set_to_none=True)
        loss.backward()
        opt.step()
        if step in [steps*2//3,steps*5//6]:
            opt.param_groups[0]['lr'] *= .4
    with torch.no_grad():
        errors = []
        for pose in range(len(points)):
            pred = model(points[pose,test],landmarks[pose])['sdf'][0]
            mask = labels[pose,test].abs()*scale < .006
            errors.extend(((pred-labels[pose,test]).abs()[mask]*scale*1000).tolist())
        mae = float(np.mean(errors))
    if not np.isfinite(mae) or mae > 4:
        raise ValueError(f'{name}: held-out near-surface distance error {mae} mm')
    temporary = path.with_suffix('.pt.tmp')
    torch.save(dict(model=model.state_dict(), cfg=vars(cfg), center=center.tolist(), scale=scale,
                    keypoint=kp[0].tolist(), steps=steps, near_mae_mm=mae),temporary)
    temporary.replace(path)
    print(f'{name}: held-out near-surface error {mae:.2f} mm',flush=True)


class FrozenField:
    def __init__(self,name):
        self.saved = torch.load(CACHE/f'{name}.pt',weights_only=True)
        self.model = SingleField(Architecture(**self.saved['cfg']),SEED).eval().requires_grad_(False)
        self.model.load_state_dict(self.saved['model'])
        self.scale, self.center = self.saved['scale'], tensor(self.saved['center'])
        # The unchanged native KP tokens become diagnostic leaves in this recording.
        token_fn = self.model.net._joint_position_tokens
        def capture(*args,**kwargs):
            self.token = token_fn(*args,**kwargs).detach().requires_grad_(True)
            return self.token
        self.model.net._joint_position_tokens = capture

    def distance(self, points, kp):
        p = (tensor(points)-self.center)/self.scale
        bounded = p.clamp(-.49,.49)
        pred = self.model(bounded,(tensor(kp)-self.center)/self.scale)['sdf'][0]
        outside = (p-bounded).norm(dim=-1)
        return torch.where(outside>0,pred.relu()+outside,pred)*self.scale


def write_pair(hand,obj):
    h, o = FrozenField(hand), FrozenField(obj)
    rig, rec = Rig(hand), replay(hand,obj)
    n = len(rig.joints)
    surface = np.load(CACHE/f'{obj}-surface.npy')
    object_kp = np.array(o.saved['keypoint'])
    fields = {k:[] for k in ('embedding','embedding_gradient','object_embedding_gradient','keypoints')}
    rows = []
    for i, f in enumerate(rec['frames']):
        if f[n+11]>=2:
            break
        _, _, kp = rig.pose(f[1:1+n])
        wrist, wr = np.array(f[n+1:n+4]), rotation(f[n+12:n+16])
        origin, ob = np.array(f[n+4:n+7]), rotation(f[n+7:n+11])
        in_object = (kp @ wr.T + wrist-origin) @ ob
        nearest = np.argmin(((surface[:,None]-in_object[None,rig.tips])**2).sum(-1),axis=0)
        in_hand = (surface[nearest] @ ob.T+origin-wrist) @ wr
        # Bidirectional fingertip contact and penetration, normalized by 1 cm.
        dh = h.distance(in_hand,kp)/.01
        do = o.distance(in_object[rig.tips],object_kp)/.01
        loss = sum((d.square()+4*d.clamp(max=0).square()).mean() for d in (dh,do))
        gh,go = torch.autograd.grad(loss,(h.token,o.token))
        for k,v in dict(embedding=h.token[0],embedding_gradient=gh[0],
                        object_embedding_gradient=go[0],keypoints=tensor(kp)).items():
            fields[k].append(v.detach().numpy())
        rows.append(dict(frame=i,time=f[0],loss=loss.item()))
    layout, offset, blocks = {},0,[]
    for k,values in fields.items():
        a = np.array(values,dtype='<f4')
        assert np.isfinite(a).all() and a.any(), k
        layout[k]=dict(offset=offset,count=a.size,shape=list(a.shape))
        blocks.append(a.tobytes())
        offset += a.size
    stem = f'{hand}-{obj}'
    manifest=dict(schema='ws-replay-fields-v1',hand=hand,object=obj,frames=len(rows),rows=rows,
                  keypoint_names=rig.names,edges=rig.edges,camera=rig.camera(),arrays=layout,
                  channels=128,dtype='float32-le',binary=f'{stem}.f32.gz',
                  source=dict(poses=f'lab/grasp/{stem}.json',weights='Frozen native WorldString fields fitted to the web rigs and collision objects',
                              objective='Bidirectional fingertip contact and penetration, evaluated at saved MuJoCo poses before lift. Distinct from the execution chart objective.',
                              sample='One sample per recorded frame. Hold the final pre-lift sample during lift and shake.',
                              training_seed=SEED,validation_near_surface_mae_mm={hand:h.saved['near_mae_mm'],obj:o.saved['near_mae_mm']}))
    binary = OUTPUT/manifest['binary']
    temporary = binary.with_suffix('.gz.tmp')
    with gzip.open(temporary,'wb',compresslevel=6) as stream:
        stream.writelines(blocks)
    temporary.replace(binary)
    metadata = OUTPUT/f'{stem}.json'
    temporary = metadata.with_suffix('.json.tmp')
    temporary.write_text(json.dumps(manifest,separators=(',',':'),allow_nan=False))
    temporary.replace(metadata)
    print(stem,len(rows),'frames',flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--fit',nargs='+',choices=HANDS+OBJECTS)
    args=parser.parse_args()
    torch.set_num_threads(3)
    CACHE.mkdir(parents=True,exist_ok=True)
    OUTPUT.mkdir(parents=True,exist_ok=True)
    for name in args.fit or HANDS+OBJECTS:
        print('Preparing',name,flush=True)
        fit(name)
    if not args.fit:
        for hand in HANDS:
            for obj in OBJECTS:
                write_pair(hand,obj)
