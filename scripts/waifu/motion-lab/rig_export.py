"""Capture authored rig controls and independent evaluated witnesses. Run via take.py."""
import os, sys, bpy, json, hashlib, time
from pathlib import Path
import numpy as np

T=Path(os.environ['WAIFU_T1'])
D=Path(os.environ['MOTION_OUT'])/'rig_export'
D.mkdir(exist_ok=True,parents=True)
k,*opts=sys.argv[sys.argv.index("--")+1:]
repair='repair' in opts
only=os.environ.get('MOTION_CONTROLS')=='1'
control='mid' in opts or 'quarters' in opts or 'fine' in opts
def read(p):return json.loads(p.read_text(encoding='utf8'))
def save(p,c):p.write_text(json.dumps(c,ensure_ascii=False,separators=(',',':')),encoding='utf8')
def get(v):
    x=np.empty((len(v),3),dtype='<f4')
    v.foreach_get('co',x.ravel())
    return x
def store(x):
    y=np.ascontiguousarray(x)
    key=hashlib.sha256(y.tobytes()).hexdigest()
    path=D/'shared'/key
    if not path.exists():
        try:
            with path.open('xb') as stream:stream.write(y.tobytes())
        except FileExistsError:
            pass  # Identical content is being exported by a sibling worker.
    return key
(D/'shared').mkdir(exist_ok=True)
plan=read(T/'gem18'/'plan.json')
tags=[tag for tag,row in plan.items() if row['take']==k]
if tags:
    ref=read(T/'gem18'/'objects'/(tags[0]+'.json'))['objects']
    frames=read(T.parent/'gemini-G'/'records'/'active.json')[k]
else:
    ref=read(D.parent/'appendage'/(k+'.objects.json'))['objects']
    frames=read(D.parent/'appendage'/(k+'.frames.json'))
assert frames==sorted(set(frames))
s=bpy.context.scene
assert s.render.fps==24
s.frame_set(frames[0])
dg=bpy.context.evaluated_depsgraph_get()
rig=s.objects['Gemini.Rig']
if repair:
    # Equivalent orientations, continuous representatives. Edit in memory only.
    audit=read(D.parent/'rotation'/(k+'.json'))
    for f,key,dot in audit['flips']:
        path=rig.pose.bones[key].path_from_id('rotation_quaternion')
        for channel in range(4):
            c=rig.animation_data.action.fcurves.find(path,index=channel)
            pts=c.keyframe_points
            assert all(p.interpolation=='LINEAR' for p in pts)
            assert f in [p.co.x for p in pts] and f+1 in [p.co.x for p in pts]
            for p in pts:
                if p.co.x>f:p.co.y=-p.co.y
            c.update()
    rig.update_tag()
    s.frame_set(frames[0])
bones=[b for b in rig.data.bones if b.use_deform]
ids={b.name:i+1 for i,b in enumerate(bones)}
names=['Identity',*ids]
inv=np.linalg.inv(np.array([b.matrix_local for b in bones]))
objs=[s.objects[b['name']] for b in ref]
meta=[];channels=[];watch=[];te=[];warnings=[]
prng=np.random.default_rng(313)
sample=np.zeros((sum(a['count'] for a in ref),),dtype=bool)
for o,src in zip(objs,ref):
    n,v=src['count'],src['start']
    assert len(o.evaluated_get(dg).data.vertices)==n
    mods=list(o.modifiers)
    typ='plain'
    if mods and mods[0].type=='MESH_CACHE':
        typ='tail'
        m=mods[0]
        assert Path(bpy.path.abspath(m.filepath)).is_file()
        assert m.interpolation=='LINEAR' and m.time_mode=='FRAME' and m.play_mode=='SCENE' and m.frame_scale==1
        te.append(o)
    elif mods:
        assert mods[0].type=='ARMATURE'
        typ='dual' if mods[0].use_deform_preserve_volume else 'linear'
    entry=dict(**src,mode=typ)
    meta.append(entry)
    pick=prng.integers(0,n,min(n,4 if typ!='plain' else 1))
    if typ=='tail' and o.name.endswith('main'):
        pick=np.r_[pick,np.arange(0,5232,48),np.arange(48*105,48*106)]
    if not only and (typ!='plain' or o.name in ['Seam dot','Edge glint']):
        sample[v+pick]=True
        watch.append((o,v,np.unique(pick)))
    if typ=='tail':
        entry['file']=Path(mods[0].filepath).name
        continue
    mat=np.asarray(o.matrix_world)
    if not np.allclose(mat,np.eye(4),atol=1.e-6):entry['objectMatrix']=mat[:3].tolist()
    verts=o.data.vertices
    if o.name=='Cranium':
        assert len(mods)==2 and mods[1].type=='SUBSURF' and len(o.vertex_groups)==1
        e=rig.evaluated_get(dg).pose.bones['Head']
        a=(np.array(e.matrix)@np.linalg.inv(e.bone.matrix_local))
        x=get(o.evaluated_get(dg).data.vertices)
        p=(x-a[:3,3])@np.linalg.inv(a[:3,:3]).T
        # Undo subdivision after the known single-bone transform once.
        base=np.round(p,5).astype('f4')
        groups=['Head']
        weights=np.ones((n,1),'f4')
    else:
        assert len(verts)==n
        keys=o.data.shape_keys
        base=get(keys.key_blocks[0].data) if keys else get(verts)
        if keys:
            assert keys.use_relative
            shapes=[]
            for key in list(keys.key_blocks)[1:]:
                assert not key.vertex_group
                dx=get(key.data)-get(key.relative_key.data)
                if not np.any(dx):continue
                if key.mute:continue
                shapes.append([len(channels),store(dx),key.name])
                channels.append(key)
            entry['shapes']=shapes
        groups=[g.name for g in o.vertex_groups]
        assert len(groups)<=3
        if groups:
            weights=np.zeros((n,len(groups)),'f4')
            if len(groups)==1:
                weights.fill(1)
                assert all(abs(sum(g.weight for g in v.groups)-1)<.0002 for v in verts),o.name
            else:
                for vertex in verts:
                    for g in vertex.groups:
                        weights[vertex.index,g.group]=g.weight
                assert abs(weights.sum(1)-1).max()<.0002,o.name
        else:
            weights=np.ones((n,1),'f4')
    entry.update(base=store(base),groups=[ids[g] for g in groups] or [0],weight=store(weights))
assert len(te)==15
idx=np.flatnonzero(sample)
# Keep source order to reproduce the reference on a sample shared by all decoders.
si=[np.searchsorted(idx,v+pick) for _,v,pick in watch]
def collect(f):
    t=int(f//5)
    s.frame_set(t,subframe=(f%5)*.2)
    r=rig.evaluated_get(dg)
    assert np.max(abs(np.asarray(r.matrix_world)-np.eye(4)))<1.e-6
    m=np.array([r.pose.bones[b.name].matrix for b in bones])@inv
    offsets=np.array([o.evaluated_get(dg).matrix_world for o in te])
    assert abs(offsets-offsets[0]).max()<1.e-6
    values=np.array([key.value for key in channels],'f4')
    w=np.empty((len(idx),3),'f4')
    for j,(o,v,pick) in enumerate(watch if not control else []):
        ev=o.evaluated_get(dg)
        pts=ev.data.vertices
        a=np.array(ev.matrix_world,dtype='f4')
        vv=np.array([pts[int(z)].co[:] for z in pick],'f4')
        w[si[j]]=vv@a[:3,:3].T+a[:3,3]
    cam=s.camera
    mat=np.array(cam.matrix_world)
    span=cam.data.ortho_scale
    ctr=mat[:3,3]+(mat[:3,0]*cam.data.shift_x+mat[:3,1]*cam.data.shift_y)*span
    ctr-=mat[:3,2]*(mat[:3,2]@ctr)
    return m[:,:3,:],values,offsets[0,:3,:],w if not control else w[:0],np.r_[mat[:3,0],mat[:3,1],ctr,span]
begin=time.perf_counter()
available=set(frames)
grid=[5*n for n in frames]
if 'fractional' in opts and not only:
    # Additional native evaluations at 30 Hz with origin at the start of each take.
    grid=sorted(set(grid)|{q for q in range(frames[0]*5,frames[-1]*5+1,4) if q//5 in available and (q+4)//5 in available})
if 'pilot' in opts:grid=sorted(set(grid[::max(1,len(grid)//16)]+grid[:7]+grid[-2:]))
if 'mid' in opts:
    grid=[n*5+2.5 for n in frames if n+1 in available]
if 'quarters' in opts:
    grid=[n*5+d for n in frames if n+1 in available for d in [1.25,3.75]]
if 'fine' in opts:
    table='fine-plan.json' if tags else 'extra-plan.json'
    grid=[n*5+d*5/16 for n in read(D.parent/table)[k] for d in range(1,16) if d%4]
if 'exposure' in opts:
    # Offset samples do not coincide with the integer, dyadic, 24 or 30 Hz
    # samples. Time is measured in 1/120 s. Only keep raw independent witnesses.
    assert repair and not control
    grid=[n*5+d+.43 for n in frames if n+1 in available for d in range(5)]
data=[]
for i,f in enumerate(grid):
    data.append(collect(f))
    if i%100==0:print(k,i,len(grid),round(time.perf_counter()-begin,2),flush=True)
arr=[np.stack(a).astype('<f4') for a in zip(*data)]
assert all(np.isfinite(a).all() for a in arr)
if repair:
    D=D.parent/'corrected'
    D.mkdir(exist_ok=True)
if 'exposure' in opts:
    np.savez(D/(k+'.exposure.npz'),times=np.array(grid,'f8'),idx=idx,witness=arr[3],camera=arr[4])
elif control:
    suffix=next(name for name in ('mid','quarters','fine') if name in opts)
    np.savez(D/(k+'.'+suffix+'.npz'),times=np.array(grid,'f8'),bones=arr[0],values=arr[1],delta=arr[2],camera=arr[4])
else:
    np.savez(D/(k+'.npz'),times=np.array(grid,'i4'),bones=arr[0],values=arr[1],delta=arr[2],witness=arr[3],camera=arr[4],idx=idx)
    save(D/(k+'.json'),dict(name=k,bones=names,objects=meta,samples=len(grid),nshape=len(channels),proof=len(idx),fps=24,seconds=time.perf_counter()-begin))
print('done',len(idx),len(channels),round(time.perf_counter()-begin,2))
