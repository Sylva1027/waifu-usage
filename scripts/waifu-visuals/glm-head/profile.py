"""GLM three-quarter and profile study. Run on the original GLM-Head.blend."""

import argparse
import importlib
import sys
from math import radians
from pathlib import Path

import bpy
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).parent))
import studio  # noqa: E402

parser = argparse.ArgumentParser()
parser.add_argument("--baseline", action="store_true")
parser.add_argument("--save", action="store_true")
parser.add_argument("--folder", default="after")
parser.add_argument("--samples", type=int, default=10)
parser.add_argument("--parts", default="profile_hair,profile_ears,profile_face,profile_trim")
parser.add_argument("--angles", default="all")
args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
scene = bpy.context.scene
out = Path(bpy.data.filepath).parent / "profile"
dest = out / args.folder
dest.mkdir(exist_ok=True, parents=True)
head = bpy.data.objects["GLM • Head"]
studio.BONES.update({o.name: o for o in scene.objects if o.type == "EMPTY"})
studio.section("00 | Head controls")
control = studio.part("Orbit • azimuth")
control["Angle"] = 0.0
control.id_properties_ui("Angle").update(
    min=-90.0, max=90.0, description="Signed view angle in degrees. Negative shows the ribbon side."
)
camera = bpy.data.objects["02 · Front"]
camera.parent = control
camera.hide_set(False)
scene.camera = camera
f = control.driver_add("rotation_euler", 2)
var = f.driver.variables.new()
var.name = "view"
var.type = "SINGLE_PROP"
var.targets[0].id = control
var.targets[0].data_path = '["Angle"]'
f.driver.expression = "-view*0.017453292519943295"
scene.render.resolution_x = 1086
scene.render.resolution_y = 720
scene.render.resolution_percentage = 100
scene.render.image_settings.color_mode = "RGB"
scene.render.image_settings.compression = 8
scene.render.film_transparent = False
scene.render.use_persistent_data = True
scene.world.color = (0.8388, 0.80695, 0.87962)
scene.cycles.samples = args.samples
scene.render.filepath = "//frames/"
scene.render.fps = 30
scene.frame_start = 1
scene.frame_end = 360
if not args.baseline:
    for name in args.parts.split(","):
        print("Part", name, flush=True)
        importlib.import_module(name).build()
for frame, angle in [(1, 0), (91, 90), (181, 0), (271, -90), (361, 0)]:
    control["Angle"] = float(angle)
    control.keyframe_insert(data_path='["Angle"]', frame=frame)
    scene.timeline_markers.new(f"{angle:+d}°", frame=frame)
curve = control.animation_data.action.fcurves[0]
for pt in curve.keyframe_points:
    pt.handle_left_type = "FREE"
    pt.handle_right_type = "FREE"
    deriv = 1.55 if pt.co[0] in (1, 361) else -1.55 if pt.co[0] == 181 else 0
    pt.handle_left = pt.co - Vector((30, 30 * deriv))
    pt.handle_right = pt.co + Vector((30, 30 * deriv))
scene.frame_set(1)
if args.save:
    bpy.context.preferences.filepaths.save_version = 0
    bpy.context.view_layer.objects.active = control
    control.select_set(True)
    scene.name = "GLM · Side study"
    bpy.ops.wm.save_as_mainfile(filepath=str(out / "GLM-Profile.blend"), compress=True)
control.animation_data_clear()
control.rotation_euler = (0, 0, 0)
angles = range(-90, 91, 3) if args.angles == "all" else [int(s) for s in args.angles.split(",") if s]
for angle in angles:
    control["Angle"] = float(angle)
    control.rotation_euler.z = radians(-angle)
    control.update_tag()
    bpy.context.view_layer.update()
    scene.render.filepath = str(dest / f"{(90 + angle) // 3:03d}.png")
    bpy.ops.render.render(write_still=True)
    print("ANGLE", angle, flush=True)
