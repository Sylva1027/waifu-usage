"""Compare lateral motion of the sclerae in skull coordinates, independent of gaze."""

from pathlib import Path

import bpy
import numpy as np


def track():
    scene = bpy.context.scene
    obs = bpy.data.objects
    px = scene.render.resolution_x * scene.render.resolution_percentage / 100 / scene.camera.data.ortho_scale
    whites = [obs["Eye white • orbital dome" + suffix] for suffix in ("", ".001")]
    trace = []
    for frame in range(1, scene.frame_end + 1):
        scene.frame_set(frame)
        dg = bpy.context.evaluated_depsgraph_get()
        skull = obs["Face • cheeks and jaw"].matrix_world.inverted()
        angle = obs["Orbit • azimuth"]["Angle"]
        row = [angle]
        for eye in whites:
            obj = eye.evaluated_get(dg)
            x = np.asarray(skull @ obj.matrix_world)[0]
            verts = obj.data.vertices
            points = np.empty(len(verts) * 3, dtype=np.float32)
            verts.foreach_get("co", points)
            center = points.reshape(-1, 3).mean(axis=0, dtype=np.float64)
            row.append((np.dot(x[:3], center) + x[3]) * px)
        trace.append(row)
    return np.asarray(trace)


def report(title, trace):
    # Use the same interval in the two takes. Stop before either eye is
    # occluded by the bridge. Ignore the deliberate scanning of the pupils.
    visible = trace[np.abs(trace[:, 0]) <= 40, 1:]
    spread = np.ptp(visible, axis=0)
    print(
        title,
        "both eyes visible, frames",
        len(visible),
        "peak-to-peak x (px)",
        spread,
        "max full-shot step (px)",
        np.max(np.abs(np.diff(trace[:, 1:], axis=0)), axis=0),
        flush=True,
    )
    return spread


current = Path(bpy.data.filepath)
new = track()
assert np.max(report("current", new)) < 2
reference = current.parent.parent / current.name
if reference.is_file():
    bpy.ops.wm.open_mainfile(filepath=str(reference))
    old = track()
    assert np.allclose(new[:, 0], old[:, 0], atol=1e-4)
    report("original", old)
