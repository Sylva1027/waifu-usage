"""Read-only use of the existing artist's material + curve extractor on an unused G take."""
import os,sys,bpy,json,importlib.util
from pathlib import Path
T=Path(os.environ['WAIFU_T1'])
D=Path(os.environ['MOTION_OUT'])/'appendage'
D.mkdir(exist_ok=True)
k=sys.argv[-1]
audit=json.loads((T.parent/'gemini-G'/'takes'/k/'audit.json').read_text())
first,last=audit['bounds']
frames=list(range(first,last+1))
assert audit['count']==len(frames)
(D/(k+'.frames.json')).write_text(json.dumps(frames))
# Empty library command line. All cache output is redirected before any export.
spec=importlib.util.spec_from_file_location('capture_g',T/'gemlook18'/'capture.py')
mod=importlib.util.module_from_spec(spec)
argv=sys.argv
try:
    sys.argv=['--']
    spec.loader.exec_module(mod)
finally:sys.argv=argv
mod.K=D
s=bpy.context.scene
d=mod.export(k,dict(take=k,first=first,frames=len(frames)),s)
if os.environ.get('MOTION_CONTROLS')=='1':
    # Visibility is the only remaining animated property outside the rig.
    # Avoid per-frame tessellation, mesh normals and triangle dictionaries.
    possible=[]
    for obj in d['objects']:
        o=s.objects[obj['name']]
        a=o.animation_data
        if o.hide_render or (a and (a.drivers.find('hide_render') or (a.action and a.action.fcurves.find('hide_render')))):
            possible.append((o,[obj['start'],obj['count']]))
    body={name:d[name]for name in ('batches','vertices','triangles')}
    body['hidden']=[]
    for f in frames:
        if possible:s.frame_set(f)
        body['hidden'].append([v for o,v in possible if o.hide_render])
    (D/(k+'.mesh.json')).write_text(json.dumps(body,ensure_ascii=False),encoding='utf8')
else:
    mod.curves(d,s,False)
    mod.flush(d)
print(k,len(frames),d['maxverts'],len(d['meshes']),d['peak'])
