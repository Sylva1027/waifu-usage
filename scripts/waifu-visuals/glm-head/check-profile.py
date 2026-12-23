"""Verify the saved orbit and its corrective shapes in a fresh Blender process."""

from math import radians

import bpy
import numpy as np

scene = bpy.context.scene
obs = bpy.data.objects
camera = scene.camera
orbit = obs["Orbit • azimuth"]
assert scene.frame_end == 360 and scene.render.fps == 30
assert not bpy.data.libraries and not any(im.source == "FILE" and not im.packed_file for im in bpy.data.images)
assert camera.parent == orbit
initial_scale = camera.data.ortho_scale
head = obs["Face • cheeks and jaw"]
rest = head.matrix_world.copy()
angles = []
measurements = []
gaps = []
expected = {1: 0, 91: 90, 181: 0, 271: -90, 361: 0}


def centre(ob, count=None):
    verts = ob.data.vertices
    if count:
        verts = list(verts)[-count:]
    return np.asarray([v.co[:] for v in verts]).mean(axis=0) @ np.asarray(
        ob.matrix_world.to_3x3()
    ).T + np.asarray(ob.matrix_world.translation)


for frame in range(1, 362):
    scene.frame_set(frame)
    graph = bpy.context.evaluated_depsgraph_get()
    angle = orbit["Angle"]
    assert abs(orbit.rotation_euler.z + radians(angle)) < 1e-5
    assert camera.data.ortho_scale == initial_scale and head.matrix_world == rest
    if frame in expected:
        assert abs(angle - expected[frame]) < 1e-5
    angles.append(angle)
    t = min(1, max(0, (abs(angle) - 15) / 43))
    volume = head.data.shape_keys.key_blocks["Malar volume"].value
    assert abs(volume - t * t * (3 - 2 * t)) < 1e-5
    sample = [volume]
    for base in ["Eyelid • sable", "Iris • violet glass"]:
        for ext in ["", ".001"]:
            obj = obs[base + ext]
            keys = list(obj.data.shape_keys.key_blocks)[1:]
            assert sum(key.value for key in keys) < 1.00001
            # Each eye and its lining must follow the same signed orbit, including the seam.
            position = sum(key.value * int(key.name[5:-1]) for key in keys)
            if abs(angle) >= 19:
                assert abs(position - angle) < 1e-4, (frame, position, angle)
            if abs(angle) <= 15:
                assert abs(position) < 1e-6
            sample.append(position)
    for label in ("Suzune I · ", "Suzune II · "):
        cord = centre(obs[label + "braided cord"].evaluated_get(graph), 16)
        ring = centre(obs[label + "eyelet"].evaluated_get(graph))
        gap = np.linalg.norm(cord - ring)
        gaps.append(gap)
        sample.extend(ring)
    measurements.append(sample)
assert np.max(np.abs(np.diff(angles))) < 1.6
assert np.allclose(measurements[0], measurements[-1], atol=1e-6)
assert np.allclose(measurements[:181], measurements[180::-1], atol=1e-4)
assert np.allclose(measurements[180:], measurements[360:179:-1], atol=1e-4)
print(f"361 frames evaluated, cord to ring centre: {min(gaps) * 100:.2f} to {max(gaps) * 100:.2f} design units")
# The cord ends inside the outer radius of the suspension loop.
assert max(gaps) < 0.09
