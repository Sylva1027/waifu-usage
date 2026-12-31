"""Export the two special absolute shape-key cycles, phase and visibility."""
from pathlib import Path
import sys,os,bpy,numpy as np,json
t=sys.argv[-1]
D=Path(os.environ['MOTION_OUT'])
out=D/'ink-source'
S=bpy.context.scene
base=np.load(D/'rig_export'/(t+'.npz'))
frames=base['times']
rows=[]
for o in sorted((o for o in S.objects if o.name.startswith('Gemini Spiral')),key=lambda x:x.name):
    c=o.data;s=c.splines[0]
    keys=c.shape_keys
    assert s.type=='POLY'
    curve=keys.animation_data.action.fcurves[0]
    data=[dict(name=k.name,time=k.frame,mode=k.interpolation,values=[[p.co.x,p.co.y,p.co.z,p.radius,p.tilt]for p in k.data])for k in keys.key_blocks]
    track=[[p.co.x,p.co.y,p.interpolation]for p in curve.keyframe_points]
    visible=[]
    for f in np.arange(frames.min()/5,frames.max()/5+.125,.25):
        S.frame_set(int(f),subframe=float(f%1))
        visible.append([f,not o.hide_render,o.visible_camera,keys.eval_time,[(j,q.value)for j,q in enumerate(keys.key_blocks) if q.value]])
    rows.append(dict(name=o.name,material=c.materials[0].name,n=len(s.points),depth=c.bevel_depth,rings=2*c.bevel_resolution+4,
           controls=data,track=track,visible=visible,prop=curve.data_path,relative=keys.use_relative))
(out/(t+'.special')).write_text(json.dumps(rows,separators=(',',':')))
