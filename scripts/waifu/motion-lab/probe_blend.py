"""Dump the actual evaluation stack on a disposable .blend copy."""
import bpy, json, os, pathlib, sys
from collections import Counter
from pathlib import Path
import numpy as np
out=Path(os.environ['MOTION_OUT'])
s=bpy.context.scene
c=Counter()
by={}
for o in sorted(s.objects,key=lambda u:u.name):
    if o.type!='MESH' or o.hide_render: continue
    m=[]
    for mod in o.modifiers:
        name=mod.type
        if name=='ARMATURE':
            name+='-'+('DQS' if mod.use_deform_preserve_volume else 'LBS')
        if name=='MESH_CACHE':
            name+='-'+mod.interpolation
            if not any('path' in e for e in by.values()):
                print('cache path',bpy.path.abspath(mod.filepath),mod.frame_start,mod.frame_scale,mod.time_mode)
        m.append(name)
    key=','.join(m)+(' sk' if o.data.shape_keys else '')
    b=by.setdefault(key,dict(count=0,vertices=0,names=[]))
    b['count']+=1
    b['vertices']+=len(o.data.vertices)
    b['names'].append(o.name)
    if o.name in ('V3 Tail main','Cranium','V3 Petticoat','V3 Arm','Guide Iris L','Hair shoulder wave','G · Underfrill'):
        print(o.name,[z.name for z in o.vertex_groups],o.parent and o.parent.name,o.parent_type,o.parent_bone,
              [(z.name,z.type,z.show_render) for z in o.modifiers],
              [z.name for z in o.data.shape_keys.key_blocks][:14] if o.data.shape_keys else None)
print('stacks',[(k,v['count'],v['vertices'],v['names'][:3]) for k,v in by.items()])
(out/'stacks.json').write_text(json.dumps(by,ensure_ascii=False,indent=2),encoding='utf8')
