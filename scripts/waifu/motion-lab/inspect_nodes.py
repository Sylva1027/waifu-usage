import os,sys,json,pathlib,bpy,collections
t=sys.argv[-1]
D=pathlib.Path(os.environ['MOTION_OUT'])/'inspect_nodes'
s=bpy.context.scene
groups={}
for o in s.objects:
    if o.type!='MESH' or o.hide_render:continue
    for m in o.modifiers:
        if m.type=='NODES':
            g=m.node_group
            if g.name not in groups:
                nodes=collections.Counter(n.bl_idname+(' '+n.operation if hasattr(n,'operation') else '') for n in g.nodes)
                curves=[c.data_path for c in g.animation_data.action.fcurves] if g.animation_data and g.animation_data.action else []
                groups[g.name]=dict(nodes=nodes,curves=curves,count=0,first=o.name)
            groups[g.name]['count']+=1
mod=s.objects['V3 Tail main'].modifiers[0]
obj=dict(groups=groups,start=mod.frame_start,scale=mod.frame_scale,play=mod.play_mode,interp=mod.interpolation,time=mod.time_mode,frame=s.frame_start,ofs=mod.eval_frame)
(D/(t+'.json')).write_text(json.dumps(obj,ensure_ascii=False),encoding='utf8')
