"""Audit local quaternion signs and bind transforms, without saving the Blender file."""
import numpy as np, bpy, json, sys, os
from pathlib import Path
out=Path(os.environ['MOTION_OUT'])/'rotation'
t=sys.argv[-1]
s=bpy.context.scene
rig=s.objects['Gemini.Rig']
bones=rig.data.bones
action=rig.animation_data.action
F=json.loads((Path(os.environ['WAIFU_T1']).parent/'gemini-G/records/active.json').read_text()).get(t)
if F is None:F=json.loads((out.parent/'appendage'/(t+'.frames.json')).read_text())
f=np.array(F)
names=[b.name for b in bones]
rest=np.array([np.asarray(b.matrix_local) for b in bones])
parents=[names.index(b.parent.name) if b.parent else -1 for b in bones]
active=[i for i,b in enumerate(bones) if b.use_deform]
s.frame_set(F[0])
issues=[];spots=[];types={};curves=[]
for b in rig.pose.bones:
    key=b.name
    info=[key,b.rotation_mode,len(b.constraints),b.bone.inherit_scale,b.bone.use_local_location,b.bone.use_inherit_rotation]
    if info[1:]!=['QUATERNION',0,'FULL',True,True]: issues.append(info)
    for p in ['rotation_quaternion','location','scale']:
        path=b.path_from_id(p)
        values=[]
        for i,x in enumerate(getattr(b,p)):
            c=action.fcurves.find(path,index=i)
            if not c:values.append([x]*len(f));continue
            values.append([c.evaluate(n) for n in F])
            interp=c.keyframe_points[0].interpolation
            types[interp]=types.get(interp,0)+1
        a=np.array(values).T
        if p=='rotation_quaternion':
            dot=(a[:-1]*a[1:]).sum(1)
            for i in np.flatnonzero((dot<0)&(np.diff(f)==1)):
                spots.append([int(f[i]),key,float(dot[i])])
        curves.append(a)
np.savez(out/(t+'.npz'),frames=f,local=np.concatenate(curves,axis=1).reshape(len(f),len(names),10),rest=rest)
(out/(t+'.json')).write_text(json.dumps(dict(issues=issues,flips=spots,types=types,active=active,names=names,parents=parents)))
print(len(spots),issues[:5],types)
