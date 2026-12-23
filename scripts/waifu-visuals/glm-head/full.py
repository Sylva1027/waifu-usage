"""Build the full-length GLM turntable on the corrected reading head."""

import argparse
import sys
from pathlib import Path
from math import radians, sin, cos

import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).parent))
import studio  # noqa: E402
import full_tail  # noqa: E402
import full_locks  # noqa: E402
import full_wardrobe as clothes  # noqa: E402
from reading_costume import world  # noqa: E402
from profile_face import data, smooth  # noqa: E402
from reading_eyes import shape, bind  # noqa: E402

scene = bpy.context.scene
obs = bpy.data.objects
head = obs["GLM • Head"]
cam = scene.camera
out = Path(bpy.data.filepath).parent.parent.parent / "full"
out.mkdir(parents=True, exist_ok=True)
studio.BONES.update({o.name: o for o in scene.objects if o.type == "EMPTY"})
studio.section("10 | Body · controls")
hips = studio.part("Pelvis · sacrum", world((0, 983, -1)))
chest = studio.part("Spine · waist", world((0, 902, 4)))
book = studio.part("Monograph · pivot", world((0, 815, 142)))
bpy.context.view_layer.update()
for ob, parent in [(head, chest), (chest, hips), (book, chest)]:
    ob.parent = parent
    ob.matrix_parent_inverse = parent.matrix_world.inverted()
clothes.torso(chest)
clothes.book(book)
clothes.dress(hips)
clothes.lower(hips)
chain = full_tail.build(hips)


def rotation(axis, a):
    return Matrix.Rotation(radians(a), 3, axis)


def camera(angle, elevation, center):
    right = Vector((cos(radians(angle)), -sin(radians(angle)), 0))
    forward = Vector(
        (
            -sin(radians(angle)) * cos(radians(elevation)),
            -cos(radians(angle)) * cos(radians(elevation)),
            sin(radians(elevation)),
        )
    )
    up = forward.cross(right)
    cam.matrix_world = Matrix((right, up, forward)).transposed().to_4x4()
    cam.location = forward * 31 + Vector(world((0, center, 0)))


portrait = rotation("Z", 18) @ rotation("Y", -16) @ rotation("Z", 14)
anchor = Vector(world((0, 582, 22)))
offset = anchor - portrait @ anchor + Vector((0.09, 0, 0.17))
head["Portrait"] = 0.0
head.id_properties_ui("Portrait").update(min=0.0, max=1.0)
head["Look left"] = 0.46
head["Look down"] = 0.09
head["Blink L"] = head["Blink R"] = 0.035


def morph(ob, name, pts, formula):
    if not ob.data.shape_keys:
        ob.shape_key_add(name="Basis", from_mix=False)
    k = shape(ob, name, pts)
    bind(k, formula, [("t", head, "Portrait")])


# Reuse the profile correctives in their calibrated range. Return them to
# a common rear shape before the atan2 branch cut at the back of the head.
orbit = obs["Orbit • azimuth"]
original = orbit.animation_data.drivers.find('["Angle"]')
orbit["Raw bearing"] = 0.0
original.data_path = '["Raw bearing"]'
driver = orbit.driver_add('["Angle"]').driver
coord = driver.variables.new()
coord.name = "a"
coord.type = "SINGLE_PROP"
coord.targets[0].id = orbit
coord.targets[0].data_path = '["Raw bearing"]'
driver.expression = "min(90,max(-90,a))*smoothstep(0,58,169-abs(a))"


def hair():
    for ob in list(scene.objects):
        if ob.type not in ("MESH", "CURVE"):
            continue
        if ob.name.startswith("Flick • outer"):
            ob.hide_render = True
            ob.hide_set(True)
            continue
        if not ob.name.startswith(
            (
                "Satin •",
                "Flick •",
                "Fall •",
                "Silk •",
                "Loose lock • inverted",
                "Loose lock • silk",
                "Loose lock • right arc",
                "Curl • sky",
                "Mantle ",
                "Indigo •",
                "Crown • foundation",
            )
        ):
            continue
        co = data(ob)
        v = 400 - co[:, 2]
        if np.max(v) < 555:
            continue
        t = smooth((v - 509) / 302)
        q = co.copy()
        q[:, 2] -= np.maximum(0, v - 540) * 0.97 * smooth((v - 510) / 178)
        q[:, 0] *= 1 + 0.117 * t
        q[:, 1] += t * 142 + 61 * smooth((v - 553) / 105)
        if ob.name.startswith("Crown"):
            q[:, 2] = co[:, 2] + 0.26 * np.maximum(v - 633, 0)
            q[:, 1] -= t * 113
        if ob.name.startswith("Indigo"):
            q[:, 2] += np.maximum(v - 648, 0) * 0.79
            q[:, 1] -= t * 25
        if ob.name.startswith("Mantle "):
            q[:, 1] += 25 * t
            q[:, 0] += smooth((v - 664) / 153) * np.sin(co[:, 0] * 0.013) * 40
        if ob.name.startswith(("Indigo", "Satin", "Fall", "Silk")):
            q[:, 0] *= 1 - 0.152 * t
            q[:, 1] += 54 * t
        # Gravity keeps the long fall near the back when she tips her head.
        w = smooth((v - 446) / 270)
        turned = (q - np.array(offset) * 100) @ np.asarray(portrait)
        bent = q + (turned - q) * w[:, None]
        morph(ob, "Mane · fall", q, "1-t")
        morph(ob, "Mane · portrait", bent, "t")


hair()
for ob in list(bpy.data.collections["14 | Hips, stockings & boots"].objects):
    if ob.name.startswith(("Waist", "Pelvis")):
        continue
    co = data(ob)
    q = co.copy()
    v = 400 - co[:, 2]
    foot = 1 if co[:, 0].mean() > 0 else -1
    slide = smooth((v - 1050) / 246)
    q[:, 0] += slide * (-22 - 64 * foot)
    q[:, 1] -= slide * 5 * foot
    morph(ob, "Portrait · offset stance", q, "t")
clothes.section("17 | Cascade · mantle & curls", chest)
full_locks.build()

bpy.context.view_layer.update()


def match(enabled):
    head["Portrait"] = float(enabled)
    head.rotation_euler = portrait.to_euler() if enabled else (0, 0, 0)
    head.location = offset if enabled else (0, 0, 0.146)
    head["Look left"] = 0.035 if enabled else 0.46
    head["Look down"] = 0.035 if enabled else 0.09
    head.update_tag()
    bpy.context.view_layer.update()


def shot(angle):
    hero = angle == "match"
    match(hero)
    camera(-18 if hero else int(angle), 6 if hero else 4, 724)
    scene.frame_set(1)
    bpy.context.view_layer.update()


scene.render.resolution_x = 1240
scene.render.resolution_y = 1550
scene.render.resolution_percentage = 100
cam.data.ortho_scale = 15.50
scene.render.image_settings.color_mode = "RGBA"
scene.render.film_transparent = True
scene.name = "GLM · Night folio"
scene.frame_end = 1
scene.frame_set(1)
parser = argparse.ArgumentParser()
parser.add_argument("--folder", default="study")
parser.add_argument("--views", default="match,0,90,180,-90")
parser.add_argument("--size", type=int, default=50)
parser.add_argument("--samples", type=int, default=4)
parser.add_argument("--save", action="store_true")
args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
scene.cycles.samples = args.samples

scene.render.resolution_percentage = args.size
scene.render.film_transparent = False
for name in args.views.split(",") if args.views else []:
    shot(name)
    scene.render.filepath = str(out / args.folder / (name + ".png"))
    bpy.ops.render.render(write_still=True)


if args.save:
    bpy.context.preferences.filepaths.save_version = 0
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.cycles.samples = 12
    scene["Edition"] = "GLM · Full length  /  2.1 & 2.2"
    scene["Tail"] = "Tail · FK → Pose Mode → Brush.01–10"
    scene.timeline_markers.clear()
    for ob in bpy.context.selected_objects:
        ob.select_set(False)
    bpy.context.view_layer.objects.active = head
    head.select_set(True)
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                space = area.spaces.active
                space.region_3d.view_perspective = "CAMERA"
                space.region_3d.view_camera_zoom = 8
                space.overlay.show_overlays = False
                space.shading.color_type = "VERTEX"
    shot("match")
    scene.render.filepath = "//portrait/###"
    scene.name = "GLM · Embrace"
    bpy.ops.wm.save_as_mainfile(filepath=str(out / "GLM-Portrait.blend"), compress=True)
    shot("0")
    scene.name = "GLM · Turntable"
    scene.render.filepath = "//orbit/###"
    studio.section("19 | Turntable")
    turn = studio.part("Turntable · 360°")
    cam.parent = turn
    cam.name = "Full · orthographic"
    scene.render.fps = 24
    scene.frame_end = 144
    for f, r in [(1, 0), (145, -360)]:
        turn.rotation_euler.z = radians(r)
        turn.keyframe_insert(data_path="rotation_euler", index=2, frame=f)
    for p in turn.animation_data.action.fcurves[0].keyframe_points:
        p.interpolation = "LINEAR"
    for j in range(8):
        scene.timeline_markers.new(f"{j * 45}°", frame=1 + 18 * j)
    scene.frame_set(1)
    bpy.ops.wm.save_as_mainfile(filepath=str(out / "GLM-Full.blend"), compress=True)
