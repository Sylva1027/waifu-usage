"""Read a historical pre-cache geometry's actual deform modifiers, without saving."""
import bpy, sys, os, json
import numpy as np
from pathlib import Path

name=sys.argv[sys.argv.index('--')+1]
out=Path(os.environ['MOTION_OUT'])/'cue'
scene=bpy.context.scene
scene.frame_set(scene.frame_start)
dg=bpy.context.evaluated_depsgraph_get()
mesh=sorted((o for o in scene.objects if o.name.startswith('V3 Tail ')and o.type=='MESH'),key=lambda a:a.name)
assert len(mesh)==15
rig=scene.objects.get('Gemini.Rig')
def vertices(o):
    x=np.empty((len(o.data.vertices),3),'f4')
    o.data.vertices.foreach_get('co',x.ravel())
    return x
payload={}
info={'armature':rig.name if rig else None,'frames':[scene.frame_start,scene.frame_end],'objects':[]}
for i,o in enumerate(mesh):
    v=vertices(o)
    b=np.array(o.matrix_world)
    w=np.zeros((len(v),len(o.vertex_groups)),'f4')
    for j,u in enumerate(o.data.vertices):
        for k in u.groups:w[j,k.group]=k.weight
    payload[f'p{i}']=v
    payload[f'b{i}']=b
    payload[f'w{i}']=w
    info['objects'].append(dict(name=o.name,count=len(v),bone=o.parent_bone,parent=o.parent.name if o.parent else None,
        groups=[g.name for g in o.vertex_groups],weight=[float(w.sum(1).min()),float(w.sum(1).max())],
        mods=[(m.type,bool(getattr(m,'use_deform_preserve_volume',False)))for m in o.modifiers],
        keys=[a.name for a in o.data.shape_keys.key_blocks]if o.data.shape_keys else []))
if rig:
    info['bones']=[b.name for b in rig.data.bones if b.use_deform]
    rest=np.array([b.matrix_local for b in rig.data.bones if b.use_deform])
    inv=np.linalg.inv(rest)
    payload['rest']=rest
    entry=rig.evaluated_get(dg)
    payload['palette']=np.array([entry.pose.bones[k].matrix for k in info['bones']])@inv
    payload['arm']=np.array(rig.matrix_world)
source=next(o for o in mesh if o.name=='V3 Tail main')
if source.data.shape_keys:
    # On this branch Blender retained curve targets but stripped the skeleton.
    # Store only the scalar animation, object matrix, and a diagnostic centreline.
    keys=source.data.shape_keys.key_blocks
    info['relative']=[keys.find(key.relative_key.name) for key in keys]
    def center(key):
        p=np.empty((len(key.data),3),'f4')
        key.data.foreach_get('co',p.ravel())
        return p[:5232].reshape(109,48,3).mean(1,dtype='f8')
    payload['centres']=np.stack([center(key) for key in keys])
    values=[];matrices=[]
    for f in range(scene.frame_start,scene.frame_end+1):
        scene.frame_set(f)
        obj=source.evaluated_get(dg)
        values.append([key.value for key in keys])
        matrices.append(np.array(obj.matrix_world))
    payload['values']=np.array(values)
    payload['matrices']=np.array(matrices)
np.savez(out/(name+'.binding.npz'),**payload)
(out/(name+'.binding.json')).write_text(json.dumps(info,ensure_ascii=False),encoding='utf8')
