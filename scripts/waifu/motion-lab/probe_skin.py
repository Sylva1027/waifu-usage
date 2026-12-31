from pathlib import Path
import os,sys,json,bpy,numpy as np
s=bpy.context.scene
take=sys.argv[-1]
s.frame_set(s.frame_start)
d=bpy.context.evaluated_depsgraph_get()
r=s.objects['Gemini.Rig'].evaluated_get(d)
print('frame',s.frame_current)
mod=s.objects['V3 Tail main'].modifiers[0]
print('cache',mod.frame_start,mod.frame_scale,mod.time_mode,mod.interpolation,mod.play_mode,mod.eval_frame)
for name in ['Cranium','V3 Long train trim.001','V3 Train bead.001','V3 Petticoat','V3 Arm','Hair shoulder wave','V3 Outsole','G · Garter edge']:
    o=s.objects[name]
    e=o.evaluated_get(d)
    vi=100
    v=o.data.vertices[vi]
    g=[(o.vertex_groups[h.group].name,h.weight) for h in v.groups]
    m=o.modifiers[0]
    a=np.array(v.co)
    b=np.array(e.data.vertices[vi].co)
    print(name,m.show_viewport,e.modifiers[0].show_viewport,np.round(o.matrix_world.translation[:],4),np.round(e.matrix_world.translation[:],4),'vg',g)
    print('pos', np.round(a,4),np.round(b,4))
    for gn,w in g:
        bone=r.pose.bones[gn]
        pose=bone.matrix@bone.bone.matrix_local.inverted()
        print('bone',gn,np.round(pose@v.co,4),'loc',np.round(pose.translation[:],4),'rest',np.round(bone.bone.matrix_local.translation[:],3))
print('qual',r.data.pose_position)
