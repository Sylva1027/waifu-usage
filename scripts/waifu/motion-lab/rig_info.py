import bpy, json, sys, os, numpy as np
from collections import Counter
from pathlib import Path
s=bpy.context.scene
rig=s.objects['Gemini.Rig']
take=sys.argv[-1]
out=Path(os.environ['MOTION_OUT'])
plan=json.loads((Path(os.environ['WAIFU_T1'])/'gem18'/'plan.json').read_text())
f=sorted({i for seg in plan.values() if seg['take']==take for i in range(seg['first'],seg['last']+1)})
s.frame_set(f[0])
dg=bpy.context.evaluated_depsgraph_get()
objs=sorted((o for o in s.objects if o.type=='MESH' and (not o.hide_render or o.name.startswith('Guide '))),key=lambda o:o.name)
print('objects',len(objs), 'armature',rig.matrix_world)
print('bones',[(b.name,b.use_deform,b.bbone_segments) for b in rig.data.bones if not b.use_deform or b.bbone_segments>1])
for o in objs:
    for m in o.modifiers:
        if m.type=='MESH_CACHE':assert Path(bpy.path.abspath(m.filepath)).is_file()
print('skinned',Counter((o.parent.name if o.parent else None,o.parent_type,o.parent_bone) for o in objs if o.modifiers))
print('not skinned',Counter((o.parent.name if o.parent else None,o.parent_type,o.parent_bone) for o in objs if not o.modifiers))
print('armature modifiers',Counter((m.use_deform_preserve_volume, m.object.name, m.vertex_group, m.use_vertex_groups, m.use_bone_envelopes) for o in objs for m in o.modifiers if m.type=='ARMATURE'))
print('shape keys',Counter(len(o.data.shape_keys.key_blocks) for o in objs if o.data.shape_keys))
print('groups',Counter(len(o.vertex_groups) for o in objs))
for name in ('V3 Petticoat','V3 Arm','Cranium','Hair shoulder wave','Guide Iris L','Seam dot','V3 Tail main'):
    o=s.objects.get(name)
    if not o:continue
    print(name, np.round(o.matrix_world,3).tolist(),[a.name for a in o.vertex_groups], [k.name for k in o.data.shape_keys.key_blocks][:3] if o.data.shape_keys else '-')
seq=[];mat=[];root=[]
for i in [f[0],f[0]+.8,f[1],f[len(f)//2],f[-1]]:
    s.frame_set(int(i), subframe=i-int(i))
    r=rig.evaluated_get(dg)
    root.append(np.array(r.matrix_world))
    seq.append(np.array([np.linalg.inv(r.matrix_world)@np.asarray(o.evaluated_get(dg).matrix_world) for o in objs]))
    mat.append(np.array([np.asarray(pb.matrix)@np.linalg.inv(pb.bone.matrix_local) for pb in r.pose.bones]))
m=np.array(mat); err=np.abs(np.linalg.svd(m[:,:,:3,:3],compute_uv=False)-1)
print('sv',err.max(),[(b.name,round(err[:,j].max(),5)) for j,b in enumerate(r.pose.bones) if err[:,j].max()>.0001])
print('root',np.abs(np.diff(root,axis=0)).max())
moved=np.abs(np.diff(seq,axis=0)).max(axis=(0,2,3))>.00005
print('different',sum(moved),[o.name for o,ok in zip(objs,moved) if ok][:12])
print('cameras',s.camera.name,s.camera.data.ortho_scale)
print('non-rigid subframe relative to nearest', np.max(abs(m[1]-m[2])),np.max(abs(m[1]-.2*m[0]-.8*m[2])))
