"""Bake the demo rest pose with the XHand gallery model trained on the bare hand.

Run from surface_supervision_20261124 with camera_refine_20261124/code, the
archived AWR package and iclr_rebuttal source on PYTHONPATH.
Input is the website's right-hand rig. Output uses palm-local metres (10 µm units)
and the owning rigid link per sample. The left display mirrors the same learned field.
"""
import argparse
import gzip
import json
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from scipy import ndimage
from skimage.measure import marching_cubes
from iclr_rebuttal.model import load
from grasping.xhand_fk import XHandForwardKinematics
from thumb_round import A, Hand, JOINTS, tensor

CHECKPOINT = Path('/workspace/worldstring-grasp-model-gallery-20261117/models/xhand_demo_normal_strong_s002000.pt')
URDF = Path('simulator/assets/xhand_right/urdf/xhand_right.urdf')


def grid(axes):
    return np.stack(np.meshgrid(*axes, indexing='ij'), axis=-1).astype('f').reshape(-1, 3)


def palm_interior(xyz, shape, hand, r, t):
    """Bridge through-holes only inside the palm casing, along its thin axis."""
    casing = np.zeros(len(xyz), dtype=bool)
    for name in ('right_hand_link', 'right_hand_back_link'):
        j = hand.names.index(name)
        local = (xyz-t[j]) @ r[j].T / .8
        lo, hi = hand.bounds[j]
        use = np.flatnonzero(np.all((local>=lo) & (local<=hi), axis=1))
        distance = hand.parts[j].compute_signed_distance(tensor(local[use]), nsamples=7, nthreads=1)
        casing[use] |= distance.numpy() < 0
    body = casing.reshape(shape)
    columns = body.any(axis=0)
    # Extrapolate the two casing walls across small missing columns. Keep the
    # perimeter and the gap between the palm and thumb outside this repair.
    inside = ndimage.binary_erosion(ndimage.binary_fill_holes(
        ndimage.binary_closing(columns, iterations=3)),iterations=2)
    nearest = tuple(ndimage.distance_transform_edt(~columns, return_distances=False, return_indices=True))
    front = ndimage.median_filter(body.argmax(axis=0)[nearest],size=5)
    back = ndimage.median_filter((shape[0]-1-body[::-1].argmax(axis=0))[nearest],size=5)
    x = np.arange(shape[0])[:,None,None]
    return inside & (x >= front+1) & (x <= back-1)


def link_distances(pos, hand, r, t, links):
    """Signed distance to each rigid link, including fixed shells on that link."""
    band = .012
    distances = np.full((max(links.values()) + 1, len(pos)), band, dtype='f')
    for j, scene in enumerate(hand.parts):
        local = (pos - t[j]) @ r[j].T / .8
        lo, hi = hand.bounds[j]
        near = np.flatnonzero(np.all((local >= lo-band/.8) & (local <= hi+band/.8), axis=1))
        if not len(near):
            continue
        distance = .8 * scene.compute_signed_distance(tensor(local[near]), nsamples=7, nthreads=1).numpy()
        bone = links[hand.names[j]]
        distances[bone, near] = np.minimum(distances[bone, near], distance)
    return distances


def bind(pos, bones):
    # The mesh and native occupancy samples use the same rigid-link ownership.
    skin = np.column_stack((bones, bones, np.zeros_like(bones))).astype('uint8')
    xyz = np.rint((pos @ A.T / .8) * 100000).astype('int16')
    return {'positions': xyz.ravel().tolist(), 'skin': skin.ravel().tolist()}


def articulated_surface(axes, xyz, step, residual, hand, r, t, links, digits):
    shape = tuple(map(len, axes))
    parts = link_distances(xyz, hand, r, t, links).reshape((-1, *shape))
    finger_fields = [parts[digits == digit].min(axis=0) for digit in np.unique(digits)]
    palm = palm_interior(xyz, shape, hand, r, t)
    vertices, triangles, owners = [], [], []
    offset = 0
    for bone, native in enumerate(parts):
        digit = digits[bone]
        field = native + residual
        solid = field < 0
        repair = solid | palm if bone == 0 else solid
        filled = ndimage.binary_fill_holes(ndimage.binary_closing(repair, iterations=1))
        added = filled & ~solid
        field[added] = -step * ndimage.distance_transform_edt(filled)[added]
        labels, _ = ndimage.label(field < 0)
        small = np.bincount(labels.ravel()) < 80
        field[small[labels]] = step
        field = ndimage.gaussian_filter(field, .9)
        if digit:
            # Keep a narrow clearance at rest where two finger shells meet.
            # The palm and each finger root can overlap at their mechanical joint.
            other = np.minimum.reduce([f for i, f in enumerate(finger_fields) if i and i != digit])
            field = np.maximum(field, .5 * (finger_fields[digit] - other) + .0004)
        assert min(np.take(field,i,axis=k).min() for k in range(3) for i in (0,-1)) > 0
        v, faces, _, _ = marching_cubes(field, 0, spacing=(step,)*3, allow_degenerate=False)
        v += xyz[0]
        if np.einsum('ij,ij->i',v[faces[:,0]],np.cross(v[faces[:,1]],v[faces[:,2]])).sum() < 0:
            faces = faces[:, ::-1]
        vertices.append(v)
        triangles.append(faces + offset)
        owners.append(np.full(len(v), bone))
        offset += len(v)
    return np.concatenate(vertices), np.concatenate(triangles), np.concatenate(owners)


def fit_rest_pose(model, keypoints, hand, r, t):
    """Fit the two existing readouts to bare CAD at the website's displayed rest pose."""
    rng = np.random.default_rng(37219)
    torch.manual_seed(37219)
    triangles = np.concatenate([(mesh.vertices @ r[j] * .8 + t[j])[mesh.faces]
                                for j, mesh in enumerate(hand.mesh)])
    areas = np.linalg.norm(np.cross(triangles[:,1]-triangles[:,0],
                                    triangles[:,2]-triangles[:,0]),axis=1)
    tri = triangles[rng.choice(len(areas),160000,p=areas/areas.sum())]
    uv = rng.random((len(tri),2,1))
    uv = np.where(uv.sum(1,keepdims=True)>1,1-uv,uv)
    surface = tri[:,0] + ((tri[:,1:]-tri[:,:1])*uv).sum(1)
    near = surface + rng.normal(size=surface.shape)*rng.uniform(.0002,.007,(len(tri),1))
    bbox = triangles.reshape(-1,3)
    volume = rng.uniform(bbox.min(0)-.012,bbox.max(0)+.012,(80000,3))
    samples = rng.permutation(np.concatenate([near,volume])).astype('f')
    labels = torch.from_numpy(hand.sdf(samples,r,t)).cuda()
    field = model.net
    features = []
    hook = field.output_proj.register_forward_pre_hook(lambda module,args: features.append(args[0].detach().reshape(-1,args[0].shape[-1]).float()))
    with torch.autocast('cuda',dtype=torch.bfloat16):
        for chunk in np.array_split(samples,40):
            model(torch.from_numpy(chunk).cuda(),keypoints)
    hook.remove()
    features = torch.cat(features)
    heads = (field.sdf_head,field.sdf_shared_adapter,field.output_proj)
    params = [p for module in heads for p in module.requires_grad_(True).parameters()]
    optimizer = torch.optim.AdamW(params,lr=.0002,weight_decay=.00001)
    def losses(ids):
        token, target = features[ids],labels[ids]
        sdf = field.sdf_from_shared_features(token[None]).flatten()*model.architecture.sdf_scale
        logits = field.output_proj(token)
        distance = F.smooth_l1_loss(sdf*250,target*250,beta=.12)
        occ = F.cross_entropy(logits,(target.abs()<.004).long())
        return distance + .28*occ
    valid = torch.arange(8192,device='cuda')
    best = float(losses(valid)); saved = [p.detach().clone() for p in params]
    with torch.enable_grad():
        for step in range(2400):
            ids = torch.randint(len(valid),len(labels),(2048,),device='cuda')
            optimizer.zero_grad(set_to_none=True)
            loss = losses(ids)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(params,3.)
            optimizer.step()
            if (step+1)%400==0:
                with torch.no_grad():
                    score=float(losses(valid))
                    print('rest-pose readout',step+1,score,flush=True)
                    if score<best:
                        best=score;saved=[p.detach().clone() for p in params]
    for param, value in zip(params,saved):
        param.copy_(value)
        param.requires_grad_(False)


@torch.no_grad()
def export(rig, output):
    torch.set_num_threads(2)
    model, _ = load(CHECKPOINT, 'cuda')
    hand = Hand()
    # The URDF also ships six small visual meshes for the end-effector and
    # fingertip frames. Keep the frames for FK, exclude their glyphs from all
    # surface supervision, surface cleanup, and occupancy filtering.
    indices = [i for i,name in enumerate(hand.names)
               if not name.endswith(('_ee_link', '_tip'))]
    assert len(hand.names)-len(indices) == 6
    for attribute in ('names', 'mesh', 'parts', 'bounds'):
        parts = getattr(hand, attribute)
        setattr(hand, attribute, [parts[i] for i in indices])
    joints = {j['name'].removeprefix('right_right_hand_'): j['home'] for j in rig['joints']}
    q = np.array([joints[name] for name in JOINTS])
    links = {}
    digits = np.zeros(1+len(rig['joints']), dtype=int)
    next_digit = 1
    for body in rig['bodies']:
        parent = body['parent']
        group = links[rig['bodies'][parent]['name'].removeprefix('right_')] if parent >= 0 else 0
        bone = body['joint'] + 1 if 'joint' in body else group
        links[body['name'].removeprefix('right_')] = bone
        if 'joint' in body:
            if group == 0:
                digits[bone] = next_digit
                next_digit += 1
            else:
                digits[bone] = digits[group]
    assert next_digit == 6
    r, t = hand.fk(q)
    # The checkpoint takes joint origins and fingertip positions from the URDF.
    # The optical marker layout and visibility observations do not enter either head.
    fk = XHandForwardKinematics.from_urdf(URDF).cuda()
    assert [name.removeprefix('right_hand_') for name in fk.joint_names] == list(JOINTS)
    pose = torch.as_tensor(q[None], dtype=torch.float32, device='cuda')
    keypoints = fk.keypoints(pose)
    fit_rest_pose(model,keypoints,hand,r,t)
    def query(x, head):
        result = []
        with torch.autocast('cuda', dtype=torch.bfloat16):
            for chunk in np.array_split(x, max(1, (len(x)+8191)//8192)):
                fields = model(torch.from_numpy(chunk).cuda(), keypoints)
                values = fields['sdf'] if head == 'sdf' else fields['occupancy_logits'].argmax(-1)
                result.append(values.flatten().float().cpu().numpy())
        return np.concatenate(result)
    ref = np.concatenate([part.vertices @ r[j] * .8 + t[j] for j,part in enumerate(hand.mesh)])
    lo, hi = ref.min(0)-.009, ref.max(0)+.009
    step = .00115
    axes = [np.arange(a,b+step,step) for a,b in zip(lo,hi)]
    xyz = grid(axes)
    raw = query(xyz, 'sdf')
    assert np.isfinite(raw).all()
    cad = hand.sdf(xyz, r, t)
    print('Rest-pose raw solid IoU:', np.count_nonzero((raw < 0) & (cad < 0)) /
          np.count_nonzero((raw < 0) | (cad < 0)), flush=True)
    # A bare mechanical shell has no tracking beads. Low-pass the field error
    # against its unmarked CAD so isolated ripples do not become hard bumps.
    # Limit outward corrections more tightly to preserve the gaps between digits.
    shape = tuple(map(len, axes))
    residual = ndimage.gaussian_filter((raw-cad).reshape(shape), 2.)
    v, faces, owners = articulated_surface(axes, xyz, step, np.clip(residual, -.00055, .00085),
                                           hand, r, t, links, digits)
    # A triangle spanning two moving links would stretch under articulation.
    assert np.all(owners[faces] == owners[faces[:, :1]])
    occ_axes = [(np.arange(np.floor((a+.5)*256),np.ceil((b+.5)*256))+.5)/256-.5 for a,b in zip(lo,hi)]
    occ_grid = grid(occ_axes)
    predicted = occ_grid[query(occ_grid,'occ') == 1]
    distances = link_distances(predicted, hand, r, t, links)
    keep = np.abs(distances.min(axis=0)) < .0024
    points = predicted[keep]
    point_bones = distances[:, keep].argmin(axis=0)
    assert len(points) > 1700 and len(np.unique(point_bones)) == len(digits)
    surface = bind(v, owners)
    surface['faces'] = faces.ravel().tolist()
    asset = {'checkpoint':CHECKPOINT.name,'readout_fit':'bare CAD at demo home','home':[j['home'] for j in rig['joints']],
             'surface':surface,'occupancy':bind(points, point_bones)}
    with gzip.GzipFile(filename=str(output),mode='wb',mtime=0) as f:
        f.write(json.dumps(asset,separators=(',',':')).encode())
    print(f'{keypoints.shape[1]} FK inputs; {len(v)} vertices, {len(faces)} triangles; '
          f'{len(points)}/{len(predicted)} native positive voxels retained',flush=True)


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('rig',type=Path);parser.add_argument('output',type=Path)
    args=parser.parse_args()
    export(json.loads(args.rig.read_text()), args.output)
