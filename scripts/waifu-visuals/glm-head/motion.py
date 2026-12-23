"""Build the eight-second GLM listening study in an independent Blender scene."""

import argparse
import sys
from math import atan2, pi, radians
from pathlib import Path

import bpy
import numpy as np
from mathutils import Euler, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import studio  # noqa: E402
from expression import rig_eye  # noqa: E402

args = argparse.ArgumentParser()
args.add_argument("--preview", default="")
args.add_argument("--save", action="store_true")
options = args.parse_args(sys.argv[sys.argv.index("--") + 1 :])
out = Path(bpy.data.filepath).parent
scene = bpy.context.scene
scene.name = "GLM · Listening"
scene.frame_start = 1
scene.frame_end = 240
scene.render.fps = 30
scene.render.fps_base = 1.0
scene.render.resolution_x = 1200
scene.render.resolution_y = 800
scene.render.resolution_percentage = 100
scene.cycles.samples = 14
scene.render.use_persistent_data = True
scene.render.film_transparent = False
scene.render.image_settings.color_mode = "RGB"
scene.world.color = (0.8388, 0.80695, 0.87962)
scene.render.image_settings.compression = 8
scene.render.filepath = "//motion/"
cam = scene.camera
screen = cam.matrix_world.to_3x3()
horiz, vert, forward = tuple(screen.col)
cam.location += vert * 0.22 - horiz * 0.48
root = bpy.data.objects["GLM • Head"]
studio.BONES[root.name] = root
studio.section("00 | Head controls")


def hinge(name, center, parent, children):
    control = studio.part(name, parent.matrix_world.inverted() @ Vector(center) if parent else center, parent)
    bpy.context.view_layer.update()
    inv = control.matrix_world.inverted()
    for ob in children:
        ob.parent = control
        ob.matrix_parent_inverse = inv.copy()
    return control


# A fixed joint under the skull, behind the jaw. Rotation is the only motion
# of the skull. The camera and projected scale do not change during the shot.
joint = hinge("Neck · upper joint", (0, -0.13, -1.65), None, [root])
joint.empty_display_size = 0.24
for prop, description in (
    ("Blink L", "Near lid closure"),
    ("Blink R", "Far lid closure"),
    ("Look left", "0 = original gaze, 1 = leftwards glance"),
):
    root[prop] = 0.0
    root.id_properties_ui(prop).update(min=0.0, max=1.0, description=description)
for side in (False, True):
    rig_eye(root, side)


def rotate(control, poses):
    control.rotation_mode = "XYZ"
    for frame, x, y, z in poses:
        control.rotation_euler = (radians(x), radians(y), radians(z))
        control.keyframe_insert(data_path="rotation_euler", frame=frame)


def facial(channel, poses):
    for frame, value in poses:
        # Keep all samples floating point. An integer endpoint changes the
        # Blender property type and quantises the entire animation on reload.
        root[channel] = float(value)
        root.keyframe_insert(data_path=f'["{channel}"]', frame=frame)


# Frame 241 is the identical next downbeat, omitted from the encoded loop.
rotate(
    joint,
    [
        (1, 0, 0, 0),
        (17, 0.35, 0.20, 0),
        (25, 1.15, 0.55, -0.2),
        (38, 0.08, 0.6, -0.55),
        (49, -0.23, 0.32, -0.23),
        (57, -0.28, 0.4, -0.38),
        (66, -1.05, 4.9, -8.7),
        (76, -1.55, 10.4, -16.25),
        (86, -1.1, 10.1, -15.6),
        (102, -1.42, 10.9, -15.9),
        (117, -1.1, 11.6, -15.8),
        (132, 1.6, 10.1, -13.5),
        (143, 3.2, 8.8, -13.0),
        (153, 1.5, 8.65, -12.8),
        (165, 0.6, 8.9, -12.2),
        (173, 0.32, 8.35, -11.35),
        (185, -0.3, 3.6, -3.1),
        (197, -0.1, 0.5, 0.7),
        (209, 0.18, 0.18, 0.15),
        (230, -0.15, 0.06, -0.14),
        (241, 0, 0, 0),
    ],
)
rotate(
    bpy.data.objects["Ear · left"],
    [
        (1, 0, 0, 0),
        (18, 0.2, 0.5, -0.3),
        (27, -1, -1.9, 1.2),
        (35, 0, -0.3, 0.1),
        (40, 0.2, -1.5, 1.1),
        (47, 4, 19.5, -6.5),
        (52, 5.6, 16, -5.5),
        (59, 6, 17.8, -6.7),
        (74, 3, 14.5, -4.2),
        (84, 4.5, 15.8, -4.8),
        (97, 5, 15.6, -5.1),
        (102, 7, 21.3, -9),
        (108, 3.5, 15.9, -5.1),
        (115, 4.7, 16.8, -6.6),
        (127, 4.4, 14.2, -5),
        (146, 1, 5.7, -2.1),
        (157, 1.8, 7.6, -2.7),
        (168, 1.3, 6.2, -1.9),
        (182, -0.6, 0.1, 1.4),
        (194, -0.3, -2.3, 1.0),
        (205, 0.45, 1.3, -0.4),
        (220, -0.2, -0.35, 0.07),
        (241, 0, 0, 0),
    ],
)
rotate(
    bpy.data.objects["Ear · right"],
    [
        (1, 0, 0, 0),
        (21, 0.7, 0.3, 0),
        (28, -1.3, 2.4, 0.6),
        (38, 0, 0.2, 0.2),
        (46, 0.4, 0.1, 0),
        (55, 3.1, 5.8, 3.6),
        (62, 2.2, 4.3, 3.1),
        (77, 2.8, 2.1, 2.5),
        (91, 2.2, 3.2, 1.6),
        (107, 2.2, 2.6, 1.5),
        (114, 2.5, 3.9, 2.1),
        (126, 1.4, 3.3, 2),
        (147, -2, 7.9, 3.2),
        (158, 0.4, 6, 1.6),
        (162, 1.2, 5.6, 1.7),
        (168, 4, -5.2, -4.5),
        (174, 2, -2.1, -2.6),
        (187, 1.4, 1.9, -0.8),
        (197, 0.7, 0.4, -0.3),
        (210, -0.9, 1.6, 0.5),
        (224, 0.5, 0.1, 0),
        (241, 0, 0, 0),
    ],
)
facial(
    "Look left",
    [
        (1, 0),
        (20, 0.025),
        (25, 0.09),
        (31, 0.065),
        (50, 0.055),
        (52, 0.1),
        (56, 1),
        (60, 0.97),
        (68, 0.9),
        (78, 0.81),
        (92, 0.82),
        (96, 0.92),
        (110, 0.90),
        (121, 0.92),
        (126, 0.72),
        (137, 0.72),
        (146, 0.63),
        (157, 0.64),
        (165, 0.61),
        (170, 0.03),
        (174, 0.066),
        (185, 0.11),
        (200, 0.01),
        (212, 0.025),
        (241, 0),
    ],
)
for far in (False, True):
    d = 0.36 if far else 0
    facial(
        "Blink R" if far else "Blink L",
        [
            (1, 0),
            (17, 0.055),
            (21, 0.11),
            (23 + d, 0.75),
            (24 + d, 1),
            (25.5, 1),
            (28.5 + d, 0.28),
            (34, 0.04),
            (41, 0.055),
            (53, 0),
            (63, 0),
            (82, 0.03),
            (102, 0.022),
            (118, 0.06),
            (132, 0.23),
            (136, 0.32),
            (140 + d, 0.88),
            (141 + d, 1),
            (145, 1),
            (150 + d, 0.34),
            (157, 0.16),
            (164, 0.13),
            (171, 0.012),
            (191, 0.03),
            (202, 0.096),
            (221, 0.033),
            (241, 0),
        ],
    )


# Work out the component of gravity and the lateral acceleration of the
# attachment point in the rotating head frame. Integrate and bake ordinary
# keyframes so scrubbing, reverse play and a clean reopen give the same result.
def swing(point, omega, damping, length, inertia):
    curves = joint.animation_data.action.fcurves
    direction = Vector((0, 0, -1))

    def position(frame):
        rot = Euler(tuple(fc.evaluate(frame) for fc in curves), "XYZ").to_quaternion()
        at = joint.location + rot @ (point - joint.location)
        vec = rot @ direction
        return at.dot(horiz), atan2(vec.dot(horiz), -vec.dot(vert))

    x = []
    angle = []
    for i in range(240):
        p, a = position(i + 1)
        x.append(p)
        angle.append(a)
    values = []
    delta = velocity = 0.0
    dt = 1 / 120
    for i in list(range(240)) * 2:
        accel = (x[(i + 1) % 240] + x[i - 1] - 2 * x[i]) * 900
        target = -(angle[i] - angle[0]) * 0.72
        for _ in range(4):
            torque = omega**2 * (target - delta) - 2 * damping * omega * velocity - inertia * accel / length
            velocity += torque * dt
            delta += velocity * dt
        values.append(delta)
    last = values[-240:]
    return last + [last[0]]


studio.section("00 | Head controls")
ribbons = bpy.data.objects["Ribbon & bells"]
for i, bell in enumerate(["Suzune I", "Suzune II"]):
    cord = bpy.data.objects[bell + " · braided cord"]
    pin = sum((v.co for v in cord.data.vertices[:16]), Vector()) / 16
    pieces = [ob for ob in ribbons.children if ob.name.startswith(bell + " ·")]
    ctrl = hinge("Pendant " + str(i + 1), pin, ribbons, pieces)
    # The near bell has the longer cord. Use subtly different periods.
    osc = swing(pin, 11.4 + i * 0.82, 0.38, 2.02 - i * 0.14, 0.39)
    ctrl.rotation_mode = "AXIS_ANGLE"
    for f, a in enumerate(osc, 1):
        ctrl.rotation_axis_angle = (a, *forward)
        ctrl.keyframe_insert(data_path="rotation_axis_angle", frame=f, index=0)


# Bias only the free ends. The original root positions of the locks, ear fur,
# crest, ribbon and liner are unchanged.
def driven_bend(obj, name, offset):
    obj.shape_key_add(name="Basis", from_mix=False)
    key = obj.shape_key_add(name=name, from_mix=False)
    key.slider_min = -1
    key.slider_max = 1
    buf = np.empty(len(key.data) * 3, dtype=np.float32)
    key.data.foreach_get("co", buf)
    pos = buf.reshape(-1, 3)
    pos += offset(pos)
    key.data.foreach_set("co", buf)
    driver = key.driver_add("value").driver
    var = driver.variables.new()
    var.name = "amount"
    var.type = "SINGLE_PROP"
    var.targets[0].id = root
    var.targets[0].data_path = f'["{name}"]'
    driver.expression = "amount"


def amount(prop, keys):
    root[prop] = 0.0
    root.id_properties_ui(prop).update(min=-1.0, max=1.0)
    facial(prop, keys)


# Bend the outer third of each ear, with a short delay after the muscular
# motion at the root. Fur, highlights and frame lines share the same field.
for i, side in enumerate(["left", "right"]):
    name = "Tip " + side
    keys = (
        [
            (1, 0),
            (27, -0.16),
            (32, 0.06),
            (40, 0),
            (44, -0.88),
            (49, 0.85),
            (55, -0.36),
            (60, 0.09),
            (69, 0),
            (101, -0.56),
            (105, 0.52),
            (110, -0.28),
            (118, 0),
            (143, 0.27),
            (152, -0.13),
            (165, 0),
            (182, 0.18),
            (189, -0.1),
            (203, 0),
            (241, 0),
        ]
        if i == 0
        else [
            (1, 0),
            (26, 0.16),
            (32, 0),
            (51, -0.38),
            (57, 0.22),
            (68, 0),
            (142, -0.12),
            (151, 0.12),
            (161, 0),
            (166, 0.68),
            (171, -0.71),
            (177, 0.33),
            (185, -0.18),
            (201, 0),
            (241, 0),
        ]
    )
    amount(name, keys)
    ear = bpy.data.objects["Ear · " + side]

    def bend(pos):
        rel = pos - np.asarray(ear.location)
        extent = np.clip((np.linalg.norm(rel, axis=1) - 0.6) / 2.15, 0, 1)
        return np.cross([0, 1, 0], rel) * (0.057 * extent**2)[:, None]

    for ob in ear.children:
        driven_bend(ob, name, bend)

for channel, anchors, params in [
    ("Hair sway", Vector((0, 0.36, -0.45)), (9.7, 0.50, 2.9, 0.53)),
    ("Silk sway", Vector((1.8, -1.6, 0.6)), (12.8, 0.38, 2.2, 0.48)),
]:
    amount(channel, [(f, max(-1.0, min(1.0, a / 0.27))) for f, a in enumerate(swing(anchors, *params), 1)])

    def sway(pos):
        h = -pos[:, 2]
        falloff = np.clip((h - 0.35) / 3, 0, 1) if channel == "Hair sway" else np.clip((h + 0.36) / 2.56, 0, 1)
        return falloff[:, None] ** 2 * (
            np.array([0.36, -0.08, 0.04]) if channel == "Hair sway" else np.array([0.26, -0.04, 0.04])
        )

    for ob in list(scene.objects):
        tags = (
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
            if channel == "Hair sway"
            else (
                "Satin · dark tie",
                "Satin · pearl pendant",
                "Satin · toggle",
                "Satin · night train",
                "Satin · ivory",
            )
        )
        if ob.name.startswith(tags):
            driven_bend(ob, channel, sway)

amount(
    "Attention",
    [
        (1, 0),
        (39, 0),
        (50, 0.45),
        (59, 0.88),
        (72, 0.94),
        (99, 1),
        (111, 0.94),
        (126, 0.8),
        (141, 0.62),
        (167, 0.48),
        (185, 0.17),
        (203, 0),
        (241, 0),
    ],
)
for ob in list(scene.objects):
    if ob.name.startswith("Smile •"):

        def soften(pos):
            u = studio.CENTRE + (studio.A * pos[:, 0] - studio.B * pos[:, 1]) * 100
            lift = 0.030 - 0.064 * ((u - 540) / 20) ** 2
            return lift[:, None] * np.asarray([-0.06, -0.26, 1.0])

        driven_bend(ob, "Attention", soften)
    elif ob.name.startswith("Brow "):

        def raise_brow(pos):
            wave = np.linspace(0, pi, len(pos))
            return (np.sin(wave) * (0.068 if ob.name.endswith("0") else 0.038))[:, None] * np.asarray(
                [-0.03, 0, 1]
            )

        driven_bend(ob, "Attention", raise_brow)

for frame, label in [
    (1, "Portrait"),
    (24, "Blink"),
    (41, "Listen"),
    (52, "Glance"),
    (60, "Follow"),
    (102, "Ear flick"),
    (141, "Slow blink"),
    (166, "Return"),
    (203, "Settle"),
]:
    scene.timeline_markers.new(label, frame=frame)
scene.frame_set(1)
if options.save:
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(out / "GLM-Motion.blend"), compress=True)

if options.preview:
    dest = out / "poses"
    dest.mkdir(exist_ok=True)
    scene.cycles.samples = 6
    scene.render.resolution_percentage = 80
    for f in map(int, options.preview.split(",")):
        scene.frame_set(f)
        scene.render.filepath = str(dest / f"{f:03d}.png")
        bpy.ops.render.render(write_still=True)
        print("POSE", f, flush=True)
