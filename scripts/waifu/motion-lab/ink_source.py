"""Recover the actual weighted NURBS including cap radius, tilt and key controls."""
from pathlib import Path
import sys,os,bpy,numpy as np,json
t=sys.argv[-1]
D=Path(os.environ['MOTION_OUT'])
dest=D/'ink-source'
dest.mkdir(exist_ok=True)
S=bpy.context.scene
source=D/'rig_export'
base=np.load(source/(t+'.npz'))
frames=base['times']
S.frame_set(int(frames[0]//5))
curves=sorted((x for x in S.objects if x.type=='CURVE' and x.name.startswith('Guide ')),key=lambda x:x.name)
present=set()
def visible(g):
    if g.hide_render:return
    present.update(o.name for o in g.objects)
    for child in g.children:visible(child)
visible(S.collection)
objects=[];actions=[]
for o in curves:
    if o.name not in present:continue
    c=o.data;keys=c.shape_keys
    assert len(c.splines)==1
    s=c.splines[0]
    assert s.type=='NURBS' and not s.use_cyclic_u
    blocks=list(keys.key_blocks) if keys else []
    action=keys.animation_data.action if keys and keys.animation_data else None
    props=[]
    for e in blocks:
        values=[[p.co.x,p.co.y,p.co.z,p.radius,p.tilt]for p in e.data]
        idx=-1
        if e!=blocks[0] and not e.mute:
            assert e.relative_key==blocks[0]
            curve=action.fcurves.find(e.path_from_id('value')) if action else None
            idx=len(actions)
            actions.append(curve if curve else float(e.value))
        props.append(dict(name=e.name,channel=idx,values=values))
    if not props:props.append(dict(name='Basis',channel=-1,values=[[p.co.x,p.co.y,p.co.z,p.radius,p.tilt]for p in s.points]))
    objects.append(dict(name=o.name,material=c.materials[0].name,n=len(s.points),order=s.order_u,res=s.resolution_u,
            endpoint=s.use_endpoint_u,depth=c.bevel_depth,rings=4+2*c.bevel_resolution,caps=c.use_fill_caps,
            weight=[p.co.w for p in s.points],keys=props))
extra=np.load(source/(t+'.mid.npz'))['times']
quarter=(extra[:,None]+np.array([-1.25,1.25])).reshape(-1)
times=np.concatenate([frames,extra,quarter])/5
y=np.zeros((len(times),len(actions)),'f4')
for i,a in enumerate(actions):
    if isinstance(a,float):y[:,i]=a
    else:y[:,i]=np.clip([a.evaluate(float(k))for k in times],0,1)
(dest/(t+'.json')).write_text(json.dumps(objects,ensure_ascii=False,separators=(',',':')),encoding='utf8')
np.save(dest/(t+'.npy'),y)
print('Curves',t,len(objects),y.shape)
