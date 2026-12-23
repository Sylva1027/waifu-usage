"""Open GLM-Motion.blend in a fresh Blender process and check the evaluated rig."""

from math import degrees

import bpy
import numpy as np

scene = bpy.context.scene
objects = bpy.data.objects
head = objects["GLM • Head"]
neck = objects["Neck · upper joint"]
assert scene.frame_start == 1 and scene.frame_end == 240 and scene.render.fps == 30
assert not bpy.data.libraries and not any(im.source == "FILE" and not im.packed_file for im in bpy.data.images)
base_camera = scene.camera.matrix_world.copy()
base_scale = scene.camera.data.ortho_scale
base_socket = neck.location.copy()
skull = objects["Face • cheeks and jaw"]
chin = min(skull.data.vertices, key=lambda a: a.co.z).co.copy()
crown = max(skull.data.vertices, key=lambda a: a.co.z).co.copy()
trace = []
names = ["Look left", "Blink L", "Blink R", "Attention", "Tip left", "Tip right", "Hair sway", "Silk sway"]
controls = [
    head,
    neck,
    objects["Ear · left"],
    objects["Ear · right"],
    objects["Pendant 1"],
    objects["Pendant 2"],
]
for frame in range(1, 242):
    scene.frame_set(frame)
    assert scene.camera.matrix_world == base_camera and scene.camera.data.ortho_scale == base_scale
    assert neck.location == base_socket
    assert np.allclose(skull.matrix_world.to_scale(), 1, atol=1e-6)
    # An integer ID property makes every intervening value snap to an endpoint.
    assert all(isinstance(head[key], float) for key in names)
    for name, channel in [
        ("Eyelid • sable", "Blink L"),
        ("Eyelid • sable.001", "Blink R"),
        ("Iris • violet glass", "Look left"),
        ("Iris • violet glass.001", "Look left"),
    ]:
        keys = list(objects[name].data.shape_keys.key_blocks)[1:]
        value = sum(k.value * i for i, k in enumerate(keys, 1)) / len(keys)
        assert abs(value - head[channel]) < 1e-5, (frame, name, value, head[channel])
    pose = [head[key] for key in names]
    pose.extend(degrees(a) for a in neck.rotation_euler)
    for p in (chin, crown):
        pose.extend((base_camera.inverted() @ skull.matrix_world @ p)[:2])
    for ob in controls:
        pose.extend(np.asarray(ob.matrix_world).flatten())
    trace.append(pose)
a = np.array(trace)
assert np.isfinite(a).all()
assert np.allclose(a[0], a[-1], atol=1e-5)
diff = np.abs(np.diff(a, axis=0))
assert diff[:, 0].max() < 0.46 and diff[:, 1:3].max() < 0.53
assert ((a[:, 1:3] > 0.01) & (a[:, 1:3] < 0.97)).all(axis=1).sum() > 20
assert a[:, 0].max() > 0.99 and a[:, 1:3].max(axis=0).min() > 0.99
assert diff[:, 8:11].max() < 2
for start, name in [(11, "chin"), (13, "crown")]:
    p = a[:, start : start + 2] * 100
    print(
        name,
        "peak displacement from first frame / design pixels",
        round(np.linalg.norm(p - p[0], axis=1).max(), 3),
    )
print("Peak turn in degrees", abs(a[:, 10]).max(), "peak rotation step", diff[:, 8:11].max())
print("Largest lookup step (gaze/left/right)", diff[:, :3].max(axis=0))
print("OK: 240 frames plus loop endpoint, gaze, both lids, neck, camera and head scale.")
