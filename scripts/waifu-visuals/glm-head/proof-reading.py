"""Render the three closure states at every requested azimuth on the fixed camera."""

import sys
from math import radians
from pathlib import Path

import bpy

scene = bpy.context.scene
obs = bpy.data.objects
orbit = obs["Orbit • azimuth"]
root = obs["GLM • Head"]
out = Path(bpy.data.filepath).parent / "proof"
scene.render.resolution_x = 900
scene.render.resolution_y = 300
scene.camera.data.ortho_scale = 9
scene.camera.location.z = -1.12
scene.cycles.samples = 5
for a in map(int, sys.argv[sys.argv.index("--") + 1 :]):
    for i, t in enumerate([0, 0.5, 1.0]):
        root.rotation_euler.z = radians(a)
        root["Blink L"] = root["Blink R"] = float(t)
        root["Look left"] = 0.54 - min(1, max(-1, a / 50)) * 0.31
        root["Look down"] = 0.67 if i == 1 else 0.0
        root.update_tag()
        bpy.context.view_layer.update()
        print("VIEW", a, i, orbit["Angle"], orbit["Socket +0"], flush=True)
        assert abs(orbit["Angle"] - a) < 0.001
        scene.render.filepath = str(out / f"{a + 90:03d}-{i}.png")
        bpy.ops.render.render(write_still=True)
