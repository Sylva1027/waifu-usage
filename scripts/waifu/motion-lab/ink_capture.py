"""An independent 30 Hz witness set for the evaluated facial curves in Blender.
Includes all vertices before occlusion. The mesh skin witnesses do not include
these pencil lines. Does not touch the .blend or run mesh material extraction.
"""
import os,sys,bpy,json,numpy as np
from pathlib import Path

k,*flags=sys.argv[sys.argv.index('--')+1:]
D=Path(os.environ['MOTION_OUT'])
T=Path(os.environ['WAIFU_T1'])
out=D/'ink-capture'
out.mkdir(exist_ok=True)
def read(f):return json.loads(f.read_text(encoding='utf8'))
scene=bpy.context.scene
rig=scene.objects['Gemini.Rig']
for f,key,dot in read(D/'rotation'/(k+'.json'))['flips']:
    data=rig.pose.bones[key].path_from_id('rotation_quaternion')
    for channel in range(4):
        c=rig.animation_data.action.fcurves.find(data,index=channel)
        for point in c.keyframe_points:
            if point.co.x>f:point.co.y=-point.co.y
        c.update()
rig.update_tag()
schedule=read(D/('raw-wax-plus' if 'extra'in flags else 'raw-wax')/'schedule.json')
cuts=set(schedule['cuts'].get(k,[]))
p=np.load(D/'rig_export'/(k+'.npz'))
times=p['times'].tolist()
p.close()
present=set()
def include(group):
    if group.hide_render:return
    present.update(m.name for m in group.objects)
    for g in group.children:include(g)
include(scene.collection)
segments={}
for tag,span in schedule['segments'].items():
    if span['take']==k:
        scene.frame_set(span['first'])
        curves=sorted((x for x in scene.objects if x.type=='CURVE' and x.name in present and
                       (not x.hide_render or x.name.startswith(('Guide ', 'Gemini Spiral')))),key=lambda x:x.name)
        closed=[] if 'extra'in flags else read(T/'gemlook18'/'web'/(tag+'.mesh.json'))['curves']['closed']
        for n in range(span['first'],span['last']+1):
            i=n-span['first']
            segments[n]=(tag,i,curves,bool(closed and closed[i]))
assert all(q//5 in segments for q in times)
rows=[];names={}
def visit(q,close):
    n=q//5
    a,i,objs,can=segments[n]
    m=n+(q%5!=0)
    b,j,_,can2=segments[m]
    if close and not(can and can2):return
    scene.frame_set(n,subframe=(q%5)/5)
    dg=bpy.context.evaluated_depsgraph_get()
    cam=scene.camera.evaluated_get(dg)
    mat=np.asarray(cam.matrix_world)
    px=800/cam.data.ortho_scale
    center=mat[:3,3]+(mat[:3,0]*cam.data.shift_x+mat[:3,1]*cam.data.shift_y)*cam.data.ortho_scale
    proj=mat[:3,:2]*px
    chunks=[]
    for o in objs:
        obj=o.evaluated_get(dg)
        if not obj.visible_camera or obj.hide_render:continue
        mesh=obj.to_mesh()
        try:
            if not len(mesh.vertices):continue
            size=len(mesh.vertices)
            vertices=np.empty(size*3,'f4')
            mesh.vertices.foreach_get('co',vertices)
            matrix=np.asarray(obj.matrix_world)
            v=vertices.reshape(-1,3)@(matrix[:3,:3].T@proj)+(matrix[:3,3]-center)@proj
            assert np.isfinite(v).all()
            fp.write(v.astype('<f4').tobytes())
            oid=names.setdefault(obj.name,len(names))
            chunks.append([oid,mesh.materials[0].name,size])
        finally:obj.to_mesh_clear()
    rows.append([q,a,i,b,j,close,chunks])
with (out/(k+'.bin')).open('wb') as fp:
    for close in (False,True):
        if close:
            for mesh in bpy.data.shape_keys:
                keys=[p for p in mesh.key_blocks if p.name.startswith(('P12 ','P0 ')) and ' open ' in p.name]
                if not keys:continue
                mesh.animation_data_clear()
                for slot in keys:slot.value=float(' open 0.0 ' in slot.name)
                mesh.update_tag()
        for q in times:
            if q%5==0 and 'integer' not in flags:continue
            if q%5!=0 and q//5 in cuts:continue
            visit(q,close)
print(k,len(rows),len(names))
(out/(k+'.json')).write_text(json.dumps(dict(names=list(names),rows=rows),separators=(',',':')),encoding='utf8')
