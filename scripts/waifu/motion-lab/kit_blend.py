"""Reopenable small guide rig, Blender 4.5. Reference shapes are static.
Build never replaces edits. Use -- build path.blend to create a second version.
Use -- export path.blend to compile the current editable design to the viewer.
"""
import os, json, sys, math, pathlib, struct
import bpy, numpy as np
from mathutils import Matrix, Euler, Vector

P = pathlib.Path(os.environ['MOTION_AUTHOR']) / 'props'
OUT = pathlib.Path(os.environ['MOTION_OUT']) / 'other'
OUT.mkdir(exist_ok=True, parents=True)
args = sys.argv[sys.argv.index('--') + 1:]
path = pathlib.Path(args[1]).resolve() if len(args) > 1 else P / 'Atelier-30.blend'
template = json.loads((P / 'design.json').read_text('utf8'))
B = Matrix(((1,0,0), (0,0,-1), (0,1,0)))
W = B.transposed()
channels = template['channels']


def base(name, data=None, parent=None):
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def draw_reference(p, root):
    buf = (P / (p['id'] + '.bin')).read_bytes()
    n, f = struct.unpack_from('<II', buf)
    vertex = np.frombuffer(buf, '<f4', 10*n, 8).reshape(n, 10)
    faces = np.frombuffer(buf, '<u4', f*3, 8+40*n).reshape(f, 3)
    mesh = bpy.data.meshes.new('Surface_' + p['id'])
    mesh.from_pydata((vertex[:, :3] @ np.asarray(W)).tolist(), [], faces.tolist())
    mesh.update()
    c = mesh.color_attributes.new(name='Pigment', domain='POINT', type='FLOAT_COLOR')
    colors = np.ones((n, 4), dtype=np.float32)
    colors[:, :3] = np.power(vertex[:, 6:9], 2.2)
    c.data.foreach_set('color', colors.reshape(-1))
    obj = base('Rest_' + p['id'], mesh, root)
    obj.matrix_parent_inverse = root.matrix_basis.inverted()
    obj.hide_select = True
    obj['note'] = 'Static fitting shape only. WebGL generates the moving surface.'


def timeline(root):
    for name, keys in zip(channels, template['motion']):
        for t, value in keys:
            root[name] = float(value)
            root.keyframe_insert(data_path='["'+name+'"]', frame=1.0+t*30, group='Performance')
        root.id_properties_ui(name).update(min=-1.0, max=1.0)
    for fc in root.animation_data.action.fcurves:
        keys = fc.keyframe_points
        for i, k in enumerate(keys):
            x, y = k.co
            lx = keys[i-1].co.x if i else x-3
            rx = keys[i+1].co.x if i+1 < len(keys) else x+3
            k.interpolation = 'BEZIER'
            k.handle_left_type = k.handle_right_type = 'FREE'
            k.handle_left = (x-(x-lx)/3, y)
            k.handle_right = (x+(rx-x)/3, y)
        fc.update()


def build():
    if path.exists():
        raise FileExistsError(f'Existing guide preserved. Select another target: {path}')
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 30
    scene.frame_start, scene.frame_end = 1, int(template['duration'] * 30)
    master = base('Performance')
    master.empty_display_size = .16
    master.show_in_front = True
    master.location.z = 3
    timeline(master)
    for j, p in enumerate(template['props']):
        slot = base('Slot_' + p['id'])
        slot.location = ((j%3-1)*3.2, 0, 1.6 - (j//3)*3.2)
        slot.empty_display_size = .04
        root = base('Root_' + p['id'], parent=slot)
        root.empty_display_size = .12
        root.location = B @ Vector(p['origin'])
        root.rotation_euler = (B @ Euler(p['axis'], 'ZXY').to_matrix() @ W).to_euler()
        root['title'] = p['title']
        for key in ['frequency', 'sag', 'scale']:
            root[key] = float(p[key])
        curve = bpy.data.curves.new('Rail_' + p['id'], 'CURVE')
        curve.dimensions, curve.bevel_depth, curve.bevel_resolution = '3D', .22, 2
        poly = curve.splines.new('POLY')
        poly.points.add(len(p['rail'])-1)
        for k, pt in enumerate(poly.points):
            pt.co = (*tuple(B @ Vector(p['rail'][k])), 1.)
            pt.radius = p['width'][k]
            pt.tilt = p['twist'][k]
        obj = base('Guide_' + p['id'], curve, root)
        obj.show_in_front = True
        obj.location = B @ Vector(p['mount'])
        draw_reference(p, root)
    bpy.context.view_layer.update()
    bpy.context.view_layer.objects.active = master
    master.select_set(True)
    scene.frame_set(1)
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == 'VIEW_3D':
                a = area.spaces.active
                a.shading.color_type = 'VERTEX'
                a.region_3d.view_distance = 9.4
                a.region_3d.view_rotation = Euler((math.pi/2, 0, 0)).to_quaternion()
                a.region_3d.view_perspective = 'ORTHO'
                a.overlay.show_floor = False
                a.overlay.show_axis_x = a.overlay.show_axis_y = False
    note = bpy.data.texts.new('Readme.txt')
    note.write('部件试作 · Rest 为静态参考。播放时只看到 Performance 的通道变化。\n'
               '编辑 Guide 内的点、半径、扭转，根点固定在本地原点。移动 Guide 改挂点。\n'
               '编辑 Root 的位置、旋转和三个自定义属性。Performance 关键帧为平切线三次曲线。\n'
               '保存副本后用 kit_blend.py export 导出，部件试作页实时生成网格。\n')
    bpy.ops.wm.save_as_mainfile(filepath=str(path), compress=True)


def q(v):
    n = round(float(v), 6)
    return int(n) if n.is_integer() else n


def vec(v):
    return list(map(q, v))


def check_transform(o):
    if any(abs(k-1) > 1e-6 for k in o.scale) or o.constraints:
        raise ValueError('Apply no scale or constraints to ' + o.name)


def export():
    bpy.ops.wm.open_mainfile(filepath=str(path), load_ui=False, use_scripts=False)
    objs = bpy.data.objects
    master = objs['Performance']
    result = template.copy()
    curves = {fc.data_path:fc for fc in master.animation_data.action.fcurves}
    motion, worst = [], 0.
    for ch in channels:
        fc = curves['["'+ch+'"]']
        keys = [[q((k.co.x-1)/30),q(k.co.y)] for k in fc.keyframe_points]
        assert keys[0][0] == 0 and keys[-1][0] == template['duration'] and keys[0][1] == keys[-1][1], ch
        for (a,y),(b,z) in zip(keys, keys[1:]):
            assert b>a
            for i in range(65):
                u = i/64
                ideal = y+(z-y)*u*u*(3-2*u)
                worst = max(worst,abs(fc.evaluate(1+30*(a+(b-a)*u))-ideal))
        motion.append(keys)
    if worst > .00002:
        raise ValueError(f'Channel tangents must be flat, x handles at thirds. Residual {worst}')
    result['motion'] = motion
    records = []
    for prev in template['props']:
        name = prev['id']
        root, obj = objs['Root_'+name], objs['Guide_'+name]
        for o in [root, obj]:
            check_transform(o)
        if obj.parent != root or len(obj.data.splines) != 1:
            raise ValueError('One polyline under each root')
        p = dict(id=name,title=root['title'],origin=vec(W@root.location))
        p['axis'] = vec((W @ root.matrix_basis.to_3x3() @ B).to_euler('ZXY'))
        for k in ['scale', 'frequency', 'sag']:
            p[k] = q(root[k])
        p['mount'] = vec(W @ obj.location)
        line = obj.data.splines[0]
        if line.type != 'POLY' or line.use_cyclic_u:
            raise ValueError('Please use an open POLY guide')
        p['rail'] = [vec(W @ obj.matrix_basis.to_3x3() @ pt.co.xyz) for pt in line.points]
        p['width'] = [q(pt.radius) for pt in line.points]
        p['twist'] = [q(pt.tilt) for pt in line.points]
        records.append(p)
    result['props'] = records
    record = dict(blender=bpy.app.version_string, source=path.name, keyframes=sum(map(len,motion)),
                  samples=65*sum(len(k)-1 for k in motion), residual=worst,
                  same=result==template, points=sum(len(r['rail']) for r in records))
    for filename,data in [('author.json', result),('author-check.json', record)]:
        (OUT / filename).write_text(json.dumps(data, ensure_ascii=False, separators=(',',':')), encoding='utf8')
    print('Guide export',record)


if args[0] == 'build':
    build()
elif args[0] == 'export':
    export()
else:
    raise ValueError('Expected build or export')
