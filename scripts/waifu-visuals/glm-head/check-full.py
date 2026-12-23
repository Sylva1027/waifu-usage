"""Run on either saved full-length file. Does not overwrite the source."""

from pathlib import Path
from math import radians
import bpy
from mathutils import Vector
import numpy as np

s = bpy.context.scene
out = Path(bpy.data.filepath).parent
obs = bpy.data.objects
rig = obs["Tail · FK"]
brush = obs["Brush · sable and pearl"]
hips = obs["Pelvis · sacrum"]
ctrl = obs["Orbit • azimuth"]
portrait = bool(obs["GLM • Head"]["Portrait"])
assert not bpy.data.libraries
assert not any(im.source == "FILE" and not im.packed_file for im in bpy.data.images)
if "Art pass" in s:
    painted = [o for o in s.objects if o.type == "MESH" and len(o.data.uv_layers)]
    images = {
        node.image
        for ob in painted
        for material in ob.data.materials
        if material and material.use_nodes
        for node in material.node_tree.nodes
        if node.type == "TEX_IMAGE"
    }
    assert all(im and im.packed_file and im.packed_file.size for im in images)
    assert {"Iris • violet glass", "Iris • violet glass.001", brush.name} <= {ob.name for ob in painted}
    assert s.use_nodes and any(node.type == "DILATEERODE" for node in s.node_tree.nodes)
    print("Packed artwork", len(images), "maps on", len(painted), "meshes", flush=True)
assert rig.parent == hips
assert len(rig.pose.bones) == 11 and len([b for b in rig.data.bones if b.use_deform]) == 10
parts = [ob for ob in s.objects if ob.name.startswith("Brush · ") and ob.type == "MESH"]
assert len(parts) == 40
for ob in parts:
    assert ob.parent == hips and len(ob.vertex_groups) == 10
    assert any(m.type == "ARMATURE" and m.object == rig and m.use_deform_preserve_volume for m in ob.modifiers)
    assert all(abs(sum(g.weight for g in v.groups) - 1) < 1e-6 for v in ob.data.vertices)
print(
    "Weighted plume", len(parts), "meshes", sum(len(ob.data.vertices) for ob in parts), "vertices", flush=True
)


def points(ob):
    obj = ob.evaluated_get(bpy.context.evaluated_depsgraph_get())
    verts = obj.data.vertices
    raw = np.empty(len(verts) * 3, dtype=np.float32)
    verts.foreach_get("co", raw)
    return raw.reshape(-1, 3) @ np.array(obj.matrix_world.to_3x3()).T + np.array(obj.matrix_world.translation)


def check_chain():
    dg = bpy.context.evaluated_depsgraph_get()
    pose = rig.evaluated_get(dg)
    for i in range(1, 11):
        pb = pose.pose.bones[f"Brush.{i:02}"]
        assert pb.bone.use_connect and (pb.head - pb.parent.tail).length < 1e-5
        assert abs((pb.head - pb.tail).length - pb.bone.length) < 1e-5
    loop = points(brush)
    for pb, pt in [
        (pose.pose.bones["Brush.01"].head, loop[:328]),
        (pose.pose.bones["Brush.10"].tail, loop[-328:]),
    ]:
        anchor = pose.matrix_world @ pb
        assert np.linalg.norm(pt.mean(axis=0) - np.array(anchor)) < 1e-4
    return loop


s.frame_set(1)
base = check_chain()
footprints = []
for ob in s.objects:
    if ob.name.startswith(("Boot · patent sole", "Boot · block heel")):
        footprints.append(points(ob)[:, 2].min())
assert len(footprints) == 4
print("Foot contacts", footprints, flush=True)
assert np.ptp(footprints) < 1e-5
width = s.camera.data.ortho_scale
views = []
cam_z = s.camera.matrix_world.translation.z
for f in range(1, s.frame_end + 2):
    s.frame_set(f)
    assert s.camera.data.ortho_scale == width
    if f in (1, 37, 73, 109):
        for obj in list(bpy.data.shape_keys) + list(s.objects):
            if obj.animation_data:
                assert all(fc.is_valid and fc.driver.is_valid for fc in obj.animation_data.drivers), obj.name
    if not portrait:
        a = ctrl["Raw bearing"]
        assert abs((a - 2.5 * (f - 1) + 180) % 360 - 180) < 0.001, (f, a)
        views.append(ctrl["Angle"])
        assert abs(s.camera.matrix_world.translation.z - cam_z) < 1e-4
if views:
    assert max(np.abs(np.diff(views))) < 6 and abs(views[0] - views[-1]) < 1e-4
    assert np.allclose(views[69:76], 0, atol=1e-4)
    print(
        "Orbit closure", len(views) - 1, "poses, max corrective step", max(np.abs(np.diff(views))), flush=True
    )

s.frame_set(1)
for i in (1, 5, 10):
    b = rig.pose.bones[f"Brush.{i:02}"]
    b.rotation_euler.x = radians(7)
    bpy.context.view_layer.update()
    test = check_chain()
    shift = 100 * np.linalg.norm(base[-328:].mean(axis=0) - test[-328:].mean(axis=0))
    print("Tip travel from", b.name, round(shift, 2), "units", flush=True)
    assert shift > 1
    b.rotation_euler.x = 0
    bpy.context.view_layer.update()
    assert np.allclose(check_chain(), base, atol=1e-5)
# The complete rig must follow the body without a second parent transform.
hips.location += Vector((0.24, 0.13, 0.27))
bpy.context.view_layer.update()
assert np.allclose(check_chain() - base, (0.24, 0.13, 0.27), atol=1e-5)
print("Rig and restored rest pose checked.", flush=True)
