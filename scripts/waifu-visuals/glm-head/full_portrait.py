"""The illustrated embrace. Apply to the still only, on top of the shared stance."""

from math import radians
import sys
from pathlib import Path

import bpy
import numpy as np

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).parent))
from profile_face import data, smooth  # noqa: E402
from reading_eyes import shape, vertices  # noqa: E402


def finish(ob, points):
    if not ob.data.shape_keys:
        ob.shape_key_add(name="Basis", from_mix=False)
    key = shape(ob, "Embrace · gesture", points)
    key.value = 1.0


def yaw(co, theta, x=0, d=0):
    u = co[:, 0] - x
    p = -co[:, 1] - d
    co[:, 0] = x + np.cos(theta) * u + np.sin(theta) * p
    co[:, 1] = -d + np.sin(theta) * u - np.cos(theta) * p


def refine():
    for group in bpy.data.collections:
        number = group.name[:2]
        if number not in {"12", "13", "14", "15", "17"}:
            continue
        for ob in group.objects:
            if ob.type not in {"MESH", "CURVE"}:
                continue
            co = data(ob)
            v = 400 - co[:, 2]
            q = co.copy()
            if number == "14":
                if ob.name.startswith(("Waist", "Pelvis")):
                    continue
                # The heel remains planted as the front foot turns outward.
                previous = vertices(ob.data.shape_keys.key_blocks["Portrait · offset stance"])
                step = previous.copy()
                front = co[:, 0].mean() > 0
                weight = smooth((v - 1180) / 90)
                yaw(step, weight * radians(-14 if front else -7), -39 if front else -5, 71 if front else -71)
                step[:, 0] += weight * (8 if front else 9)
                q += step - previous
            elif number == "17":
                # Leave breathing room around the blue lining and cuff.
                spread = smooth((v - 552) / 310)
                q[:, 0] -= spread * (23 + 14 * np.cos(v * 0.009))
                q[:, 0] += spread * np.sign(co[:, 0]) * 13
            else:
                if number == "12" and ob.name.startswith(("Hand ·", "Silk · gathered", "Cuff ·")):
                    # A relaxed hand sits higher on the left edge of the binding.
                    side = 1 if co[:, 0].mean() > 0 else -1
                    reach = smooth((-co[:, 1] - 62) / 110)
                    q[:, 2] += reach * (6 - 9.5 * side)
                    q[:, 0] -= reach * 4 * side
                if number == "13":
                    q[:, 2] += 5
                # Keep the hips over the planted foot. The book, forearms
                # and shoulders turn together beneath the counter-turned head.
                weight = smooth((1050 - v) / 280)
                yaw(q, radians(-7) if number != "15" else radians(-4.5))
                q[:, 0] += 26 * weight - 3
            finish(ob, q)


assert bpy.data.objects["GLM • Head"]["Portrait"] == 1.0
refine()
bpy.context.scene.frame_set(1)
bpy.context.scene.render.filepath = "//embrace.png"
bpy.context.view_layer.update()
out = Path(bpy.data.filepath).parent
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(out / "GLM-Embrace.blend"), compress=True)
bpy.context.scene.render.filepath = str(out / "embrace.png")
bpy.ops.render.render(write_still=True)
