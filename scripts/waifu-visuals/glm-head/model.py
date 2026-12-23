"""Assemble the GLM head in Blender, render transparent inspection views."""

import argparse
import importlib
import sys
from math import cos, radians, sin
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

sys.dont_write_bytecode = True
here = Path(__file__).resolve().parent
sys.path.insert(0, str(here))
from studio import (  # noqa: E402
    CENTRE,
    TILT,
    YAW,
    A,
    B,
    C,
    S,
    clamp,
    part,
    scale,
    section,
    use,
    xyz,
)

p = argparse.ArgumentParser()
p.add_argument("--views", default="portrait")
p.add_argument("--dir", default="work")
p.add_argument("--save", action="store_true")
p.add_argument("--samples", type=int, default=3)
p.add_argument("--size", type=int, default=100)
p.add_argument("--no", default="")
args = p.parse_args(sys.argv[sys.argv.index("--") + 1 :])
home = here.parents[2] / "output" / "glm-head"
dest = home / args.dir
dest.mkdir(exist_ok=True, parents=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.name = "GLM · portrait study"
scene.render.engine = "CYCLES"
scene.cycles.samples = args.samples
scene.cycles.use_denoising = False
scene.cycles.max_bounces = 0
scene.cycles.use_adaptive_sampling = False
scene.cycles.transparent_max_bounces = 2
scene.cycles.filter_width = 1.1
scene.render.film_transparent = True
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.render.image_settings.color_depth = "8"
scene.render.resolution_x = 1086
scene.render.resolution_y = 720
scene.render.resolution_percentage = args.size
scene.view_settings.view_transform = "Standard"
scene.view_settings.look = "None"
scene.render.use_file_extension = True
world = bpy.data.worlds.new("Atelier")
scene.world = world
world.color = (0.37, 0.35, 0.41)
section("00 | Head controls")
pivot = part("GLM • Head")
pivot.empty_display_size = 0.32
bpy.context.view_layer.update()
mask_pivot = part("Sleep mask", xyz(527, 282, 175), pivot)
bow_pivot = part("Ribbon & bells", xyz(711, 336, 124), mask_pivot)
bpy.context.view_layer.update()
for name, label in [
    ("face", "01 | Face"),
    ("ears", "02 | Fox ears"),
    ("hair", "03 | Silhouette"),
    ("mask", "06 | Eye mask"),
    ("bells", "07 | Z · double bells"),
]:
    if name in args.no.split(","):
        continue
    section(label)
    use({"mask": mask_pivot.name, "bells": bow_pivot.name}.get(name, pivot.name))
    print("Building:", name, flush=True)
    importlib.import_module(name).build()


# Tuck the clasp and the upper ribbon loops around the temple. Let the cords
# drop freely once they clear the hair. The silver bells remain undeformed.
def fit_clasp(point):
    v = 400 - point.z / scale
    u = CENTRE + (A * point.x - B * point.y) / scale
    bend = (23 + 23 * clamp((u - 663) / 68)) * clamp((456 - v) / 104) * scale
    point.x += B * bend
    point.y += A * bend


for decoration in bow_pivot.children:
    if decoration.type == "MESH":
        for vertex in decoration.data.vertices:
            fit_clasp(vertex.co)
    elif decoration.type == "CURVE":
        for spline in decoration.data.splines:
            for knot in spline.points:
                fit_clasp(knot.co)


def cam(label, angle, roll=0, shift=(0, 0), wide=1086, elev=0):
    cd = bpy.data.cameras.new(label)
    cd.type = "ORTHO"
    cd.ortho_scale = wide * scale
    cd.clip_start = 0.1
    cd.clip_end = 100
    ob = bpy.data.objects.new(label, cd)
    cameras.objects.link(ob)
    right = Vector((cos(angle), -sin(angle), 0))
    forward = Vector((-sin(angle) * cos(elev), -cos(angle) * cos(elev), sin(elev)))
    up = forward.cross(right)
    vx = cos(roll) * right - sin(roll) * up
    vy = sin(roll) * right + cos(roll) * up
    loc = forward * 16 + vx * shift[0] * scale + vy * shift[1] * scale
    ob.matrix_world = Matrix((vx, vy, forward)).transposed().to_4x4()
    ob.location = loc
    ob.hide_viewport = False
    ob.hide_set(True)
    return ob


cameras = bpy.data.collections.new("09 | Cameras")
scene.collection.children.link(cameras)
views = {
    "portrait": cam("01 · Drawing match", YAW, TILT, (26 + C * (500 - CENTRE), 40 + S * (500 - CENTRE))),
    "front": cam("02 · Front", 0, 0, (0, 2), 1086),
    "quarter": cam("03 · Three-quarter", radians(-39), 0, (0, 0), 1086),
    "profile": cam("04 · Side", radians(90), 0, (0, 0), 1086),
    "rear": cam("05 · Rear", radians(180), 0, (0, 0), 1086),
    "clay": cam("06 · Form", radians(-31), 0, (0, 0), 1086, radians(9)),
    "guide": cam("Design view", YAW, 0, (5, 0), 1086),
    "other": cam("07 · Reverse", radians(-86), 0, (0, 0), 1086),
    "high": cam("08 · Crown", radians(32), 0, (0, 20), 1240, radians(27)),
}
lights = bpy.data.collections.new("08 | Clay lights")
scene.collection.children.link(lights)
for label, pos, power, size, tint in [
    ("Key", (-4, -5, 6), 355, 5, (1, 0.94, 0.9)),
    ("Window", (4, -3, 2), 131, 4, (0.80, 0.85, 1)),
    ("Rim", (2, 3, 5), 228, 4, (0.9, 0.88, 1)),
]:
    data = bpy.data.lights.new(label, "AREA")
    data.energy = power
    data.shape = "DISK"
    data.size = size
    data.color = tint
    ob = bpy.data.objects.new(label, data)
    lights.objects.link(ob)
    ob.location = pos
    ob.rotation_euler = Vector(pos).to_track_quat("Z", "Y").to_euler()
    ob.hide_set(True)

scene.camera = views["portrait"]
for area in bpy.context.screen.areas:
    if area.type == "VIEW_3D":
        space = area.spaces.active
        space.region_3d.view_perspective = "CAMERA"
        space.region_3d.view_camera_zoom = 6
        space.region_3d.view_distance = 8.0
        space.shading.type = "MATERIAL"
        space.shading.studio_light = "studio.exr"
        space.shading.color_type = "VERTEX"
        space.shading.background_type = "VIEWPORT"
        space.shading.background_color = (0.073, 0.053, 0.093)
        space.overlay.show_overlays = False
        space.clip_end = 150
scene.render.filepath = "//renders/portrait.png"
bpy.context.view_layer.objects.active = pivot
pivot.select_set(True)
scene["Design"] = "GLM  |  Head study    /    Chibi v1"
scene["Notes"] = (
    "Hand-authored volumes, ink and vertex paint. Select a camera to change view. No reference planes or external textures."
)
bpy.context.preferences.filepaths.save_version = 0
if args.save:
    scene.cycles.samples = max(12, args.samples)
    bpy.ops.wm.save_as_mainfile(filepath=str(home / "GLM-Head.blend"), compress=True)
    scene.cycles.samples = args.samples
print(
    "Scene:",
    len(bpy.data.objects),
    "objects,",
    sum(len(m.polygons) for m in bpy.data.meshes),
    "polygons",
    flush=True,
)
clay = bpy.data.materials.new("Porcelain")
clay.use_nodes = True
clay.node_tree.nodes.get("Principled BSDF").inputs[0].default_value = (0.47, 0.42, 0.53, 1)
for name in args.views.split(","):
    if not name:
        continue
    if name.startswith("angle"):
        view = cam(name, radians(float(name[5:])))
    else:
        view = views[name]
    scene.camera = view
    bpy.context.view_layer.material_override = clay if name == "clay" else None
    scene.cycles.samples = max(5, args.samples) if name == "clay" else args.samples
    scene.cycles.use_denoising = name == "clay"
    scene.cycles.max_bounces = 2 if name == "clay" else 0
    scene.render.filepath = str(dest / (name + ".png"))
    bpy.ops.render.render(write_still=True)
    print("RENDERED", scene.render.filepath, flush=True)
