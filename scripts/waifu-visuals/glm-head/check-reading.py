"""Open the saved reading shot and check the evaluated geometry, including the loop."""

from math import atan2, degrees
from pathlib import Path

import bpy
import numpy as np

scene = bpy.context.scene
obs = bpy.data.objects
cam = scene.camera
orbit = obs["Orbit • azimuth"]
book = obs["Book · balance"]
root = obs["GLM • Head"]
skull = obs["Face • cheeks and jaw"]
assert scene.frame_end == 180 and scene.render.fps == 30
assert not bpy.data.libraries and not any(im.source == "FILE" and not im.packed_file for im in bpy.data.images)
assert scene.render.film_transparent and scene.render.image_settings.color_mode == "RGBA"
objects = [ob for ob in scene.objects if ob.name.startswith(("Hand ·", "Cloth ·", "Monograph", "Morocco ·"))]
assert len(objects) >= 16
camera = cam.matrix_world.copy()
zoom = cam.data.ortho_scale
book_local = [book.matrix_world.inverted() @ ob.matrix_world for ob in objects]
trace = []
gaps = []
sockets = []
eyes = []
# Measure the meshes after reopening the shot, independent of the controller
# expressions. Pixel distances below use the orthographic render resolution.
px = scene.render.resolution_x / zoom
view = np.asarray(camera.inverted().to_3x3())[:2]
for side, tag in ((-1, "Near"), (1, "Far")):
    group = bpy.data.collections["01c | Eyes · " + tag]

    def part(name):
        return next(ob for ob in group.objects if ob.name.split(".")[0] == name)

    eyes.append((side, part("Eye white • orbital dome"), part("Pupil"), part("Iris • violet glass")))
lids = [ob for ob in scene.objects if ob.name.startswith(("Upper lid •", "Lower lid •"))]
assert len(lids) == 4


def skin(ob):
    return next(node.node_tree for node in ob.active_material.node_tree.nodes if node.type == "GROUP")


assert all(skin(lid) == skin(skull) for lid in lids)
eye_tracks = []


def pos(ob, take=None):
    verts = ob.data.vertices
    pts = np.empty(len(verts) * 3, dtype=np.float32)
    verts.foreach_get("co", pts)
    v = pts.reshape(-1, 3)
    if take:
        v = v[-take:]
    return v @ np.asarray(ob.matrix_world.to_3x3()).T + np.asarray(ob.matrix_world.translation)


def valid_drivers():
    for block in list(bpy.data.shape_keys) + list(scene.objects):
        if block.animation_data:
            for f in block.animation_data.drivers:
                assert f.is_valid and f.driver.is_valid, (block.name, f.data_path)


for f in range(1, 182):
    scene.frame_set(f)
    dg = bpy.context.evaluated_depsgraph_get()
    if f in (1, 86, 181):
        valid_drivers()
    assert cam.matrix_world == camera and cam.data.ortho_scale == zoom
    assert np.allclose(skull.matrix_world.to_scale(), 1, atol=1e-6)
    direction = root.matrix_world.to_3x3().inverted() @ cam.matrix_world.to_3x3().col[2]
    a = degrees(atan2(-direction.x, -direction.y))
    assert abs(a - orbit["Angle"]) < 1e-4, (f, a, orbit["Angle"])
    for j, ob in enumerate(objects):
        assert np.allclose(book.matrix_world.inverted() @ ob.matrix_world, book_local[j], atol=1e-5)
    # Inspect the evaluated lid/iris weights, not just the controller.
    for name, channel in [
        ("Eyelid • sable", "Blink L"),
        ("Eyelid • sable.001", "Blink R"),
        ("Iris • violet glass", "Look left"),
        ("Iris • violet glass.001", "Look left"),
    ]:
        shapes = list(obs[name].data.shape_keys.key_blocks)[1:]
        keys = [k for k in shapes if not k.name.endswith("down")]
        steps = 6 if channel == "Look left" else 2
        assert abs(sum(k.value for k in keys) - 1) < 1e-5
        assert abs(sum(k.value * int(k.name[-1]) / steps for k in keys) - root[channel]) < 1e-5
        if channel == "Look left":
            down = [k.value for k in shapes if k.name.endswith("down")]
            assert np.allclose(down, [k.value * root["Look down"] for k in keys], atol=1e-5)

    measurements = []
    skull_space = np.asarray(skull.matrix_world.inverted().to_3x3())
    for side, white, pupil, iris in eyes:
        # First concentric ring of the iris and pupil, including when occluded.
        center = pos(iris.evaluated_get(dg))[:96].mean(axis=0)
        dot = pos(pupil.evaluated_get(dg))[:24].mean(axis=0)
        delta = np.linalg.norm(view @ (dot - center)) * px
        socket = pos(white.evaluated_get(dg)).mean(axis=0)
        anchor = (skull_space @ (socket - skull.matrix_world.translation)) * px
        local = (skull_space @ (dot - skull.matrix_world.translation)) * px
        measurements.append([delta, anchor[0], local[2]])
    eye_tracks.append(measurements)
    for label in ("Suzune I · ", "Suzune II · "):
        end = pos(obs[label + "braided cord"].evaluated_get(dg), 16).mean(axis=0)
        ring = pos(obs[label + "eyelet"].evaluated_get(dg)).mean(axis=0)
        gaps.append(np.linalg.norm(end - ring) * 100)
    # The neck centre at its top ring must move with the base of the skull.
    nape = pos(obs["Neck · nape"].evaluated_get(dg))
    socket = obs["Skull · occiput"].matrix_world.translation
    sockets.append(np.linalg.norm(nape[:56].mean(axis=0) - np.array(socket)) * 100)
    trace.append(
        [
            a,
            root["Look down"],
            root["Look left"],
            root["Blink L"],
            root["Blink R"],
            root["Twist"],
            root["Wave"],
            root["Satin"],
            *socket,
            *ring,
            *book.matrix_world.translation,
        ]
    )
assert np.allclose(trace[0], trace[-1], atol=1e-5)
assert max(gaps) < 9
assert max(sockets) < 35
angles = np.array(trace)[:, 0]
print(
    "Reading",
    Path(bpy.data.filepath).name,
    "frames",
    len(trace) - 1,
    "range",
    angles.min(),
    angles.max(),
    "max step",
    np.max(np.abs(np.diff(angles))),
    "loop closes",
    flush=True,
)
print("Cord-eyelet", min(gaps), max(gaps), "neck", min(sockets), max(sockets), flush=True)


tracks = np.array(eye_tracks)
assert np.allclose(tracks[0], tracks[-1], atol=1e-4)
separation = np.max(tracks[:, :, 0])
step = np.max(np.abs(np.diff(tracks[:, :, 1], axis=0)))
level = np.max(np.abs(tracks[:, 0, 2] - tracks[:, 1, 2]))
print(
    "Eye meshes (px): pupil-iris separation",
    separation,
    "socket lateral step",
    step,
    "pupil height mismatch",
    level,
    flush=True,
)
assert separation < 0.7 and step < 1 and level < 0.01
