import os, bpy, sys, numpy as np, json
from pathlib import Path
k=sys.argv[-1]
out=Path(os.environ['MOTION_OUT'])/'ink-probe'
out.mkdir(exist_ok=True)
scene=bpy.context.scene
dg=bpy.context.evaluated_depsgraph_get()
rows=[]
for o in sorted((o for o in scene.objects if o.type=='CURVE'),key=lambda a:a.name):
    c=o.data
    shape=c.shape_keys
    c0=c.splines[0]
    names=[] if not shape else [z.name for z in shape.key_blocks]
    row=dict(name=o.name,splines=len(c.splines),topology=[(s.type,len(s.points),len(s.bezier_points),s.use_cyclic_u,s.resolution_u)for s in c.splines],shape=names,
             bevel=[c.bevel_depth,c.bevel_resolution,c.resolution_u,c.twist_mode,c.use_fill_caps,c.twist_smooth,c.dimensions],
             action=len(shape.animation_data.action.fcurves)if shape and shape.animation_data and shape.animation_data.action else -1)
    if k in ('swing','route')and o.name in ('Guide Iris outline.001','Guide Flick','Guide Taper','Guide Lower'):
        samples=[]
        for step in range(11):
            scene.frame_set(225 if k=='swing'else 145,subframe=step/10)
            e=o.evaluated_get(dg)
            s=e.data.splines[0]
            v=np.array([p.co[:]for p in s.points]or[p.co[:]for p in s.bezier_points])
            m=e.to_mesh()
            vv=np.empty(3*len(m.vertices),'f4')
            m.vertices.foreach_get('co',vv)
            vv=vv.reshape(-1,3)
            e.to_mesh_clear()
            samples.append(dict(t=step*.1,n=len(vv),v=v.tolist(),vv=vv.tolist(),keys=[(i,q.value)for i,q in enumerate(shape.key_blocks)if q.value]if shape else []))
        row['sample']=samples
    rows.append(row)
(out/(k+'.json')).write_text(json.dumps(rows,separators=(',',':')))
