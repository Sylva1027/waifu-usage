"""Fixed-camera, independently scrub-able animation of the GLM reading bust."""

import argparse
import sys
from math import radians
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).parent))
import reading_costume as costume  # noqa: E402
import studio  # noqa: E402
from profile_face import data, smooth  # noqa: E402
from reading_eyes import bind, shape  # noqa: E402

parser = argparse.ArgumentParser()
parser.add_argument("--save", action="store_true")
parser.add_argument("--preview", default="")
parser.add_argument("--samples", type=int, default=12)
parser.add_argument("--take", choices=["listen", "other", "hesitate"], default="listen")
parser.add_argument("--draft", default="draft")
args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
other = args.take == "other"
short = args.take == "hesitate"
out = Path(bpy.data.filepath).parent
scene = bpy.context.scene
obs = bpy.data.objects
head = obs["GLM • Head"]
orbit = obs["Orbit • azimuth"]
cam = scene.camera
scene.frame_end = 180
scene.render.fps = 30
scene.render.resolution_x = 1080
scene.render.resolution_y = 1000
cam.data.ortho_scale = 11.6
cam.location.z = -0.84
scene.cycles.samples = args.samples
scene.render.image_settings.color_mode = "RGBA"
scene.render.film_transparent = True
scene.render.filepath = "//" + args.take + "/"
studio.BONES.update({o.name: o for o in scene.objects if o.type == "EMPTY"})
studio.section("00 | Head controls")


def parent_keep(ob, pivot):
    ob.parent = pivot
    ob.matrix_parent_inverse = pivot.matrix_world.inverted()


def hinge(name, p, parent=None):
    h = studio.part(name, Vector(costume.world(p)))
    if parent:
        parent_keep(h, parent)
    bpy.context.view_layer.update()
    return h


chest = hinge("Ribcage · axial turn", (0, 910, 9))
neck = hinge("Neck · root", (0, 666, 18), chest)
joint = hinge("Skull · occiput", (0, 573, 26), neck)
parent_keep(head, joint)
book = hinge("Book · balance", (0, 835, 158), chest)
costume.build(chest, book)
head.location.z += 0.17
book.scale = (0.835,) * 3
book.location.z -= 0.184


def channel(ob, key, values):
    for f, v in values:
        ob[key] = float(v)
        ob.keyframe_insert(data_path=f'["{key}"]', frame=f)


def turn(ob, poses):
    ob.rotation_mode = "XYZ"
    for frame, x, y, z in poses:
        ob.rotation_euler = tuple(map(radians, (x, y, z)))
        ob.keyframe_insert(data_path="rotation_euler", frame=frame)


def amend(ob, name, pts, formula, var):
    if not ob.data.shape_keys:
        ob.shape_key_add(name="Basis", from_mix=False)
    key = shape(ob, name, pts)
    key.slider_min = -1
    bind(key, formula, var)


def refine():
    for ob in list(scene.objects):
        name = ob.name
        if ob.type not in ("MESH", "CURVE"):
            continue
        if name.startswith("Smile •"):
            points = data(ob)
            xc = studio.CENTRE + studio.A * points[:, 0] - studio.B * points[:, 1]
            factor = 1.8 - 4.8 * ((xc - 540) / 20) ** 2
            points[:, 2] += factor
            points[:, 1] -= 1.1
            amend(ob, "Quiet mouth", points, "t", [("t", head, "Focus")])
        if name.startswith("Brow "):
            pts = data(ob)
            pts[:, 2] += np.sin(np.linspace(0, np.pi, len(pts))) * (6 if name.endswith("0") else 4)
            amend(ob, "Awake", pts, "1-t", [("t", head, "Focus")])
        if name.startswith(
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
            pts = data(ob)
            v = 400 - pts[:, 2]
            t = smooth((v - 545) / 265)
            lower = np.maximum(0, v - 560)
            q = pts.copy()
            q[:, 0] *= 1 + 0.12 * t
            q[:, 1] += t * 112 + smooth((v - 565) / 102) * 57
            q[:, 2] -= lower * 0.97 * t
            amend(ob, "Long locks", q, "1+0*t", [("t", head, "Focus")])
            tail = smooth((v - 516) / 133)
            for k in (-60, -40, -20, 20, 40, 60):
                angle = np.radians(-k) * tail
                x, y = q[:, 0], q[:, 1] + 26
                target = pts.copy()
                target[:, 0] += x * (np.cos(angle) - 1) - y * np.sin(angle)
                target[:, 1] += x * np.sin(angle) + y * (np.cos(angle) - 1)
                amend(ob, "Comb " + str(k), target, f"max(0,1-abs((a-({k}))/20))", [("a", head, "Twist")])
            amend(ob, "Drag", pts + tail[:, None] ** 1.6 * np.array([36, -4, 0]), "a", [("a", head, "Wave")])


head["Focus"] = 1.0
head["Twist"] = 0.0
head["Wave"] = 0.0
refine()
# Secondary pivots are all built in bind pose.
bells = []
for i in range(2):
    prefix = "Suzune " + ("II" if i else "I") + " · "
    cord = obs[prefix + "braided cord"]
    spindle = obs[prefix + "spindle"]
    x, y, z = data(cord)[:16].mean(axis=0)
    ctrl = hinge("Bell · suspension " + str(i + 1), (x, 400 - z, -y), obs["Ribbon & bells"])
    parent_keep(cord, ctrl)
    # Preserve the spindle's own eyelet-centred basis and driven translations.
    parent_keep(spindle, ctrl)
    bells.append(ctrl)
direction = -1 if other else 1


def act(poses):
    return [(f, x, y * direction, z * direction) for f, x, y, z in poses]


turn(
    chest,
    act(
        [
            (1, 1.5, 0, 6),
            (22, 1, 0.12, 6),
            (44, 1.6, 0, 5.8),
            (57, 1.2, -0.12, 4.6),
            (73, -0.6, -1, -10),
            (87, -1, -1.2, -14),
            (95, -0.85, -1, -13.4),
            (117, -0.64, -1, -13),
            (131, -0.2, -0.8, -10),
            (151, 1.65, 0.2, 6.4),
            (161, 1.72, 0.17, 6.22),
            (181, 1.5, 0, 6),
        ]
    ),
)
turn(
    neck,
    act(
        [
            (1, 3.1, 0.9, 0),
            (24, 3.3, 0.5, 0.5),
            (45, 2.5, 0.1, -1),
            (57, 0, -0.3, -5.6),
            (76, -1.2, -1.2, -11.6),
            (87, -0.7, -1, -10.9),
            (107, 0, -1.4, -10.7),
            (117, 1.1, -1.1, -10),
            (142, 3.9, 0.7, 1),
            (155, 3, 0.54, 0.35),
            (181, 3.1, 0.9, 0),
        ]
    ),
)
turn(
    joint,
    act(
        [
            (1, 4.7, 1.0, -0.5),
            (14, 4.52, 1.7, 0.38),
            (26, 5.0, 1.9, 1.6),
            (36, 5.1, 1.3, 0.16),
            (43, 4.2, 0.54, 0.05),
            (50, 1, -0.7, -4.3),
            (61, -2.9, -1.2, -22.6),
            (73, -2.05, -0.2, -30.7),
            (86, -1, 1.7, -30),
            (93, -0.84, 2.2, -29.4),
            (101, 1.74, 3.5, -28.6),
            (111, 1, 3.8, -28.1),
            (119, 2.6, 2.95, -27),
            (127, 4.3, 1, -18.6),
            (139, 6.2, 0.3, -2.1),
            (148, 6.3, 0.95, 1.2),
            (161, 4.1, 1.8, 0.65),
            (181, 4.7, 1.0, -0.5),
        ]
    ),
)
turn(
    book,
    act(
        [
            (1, -1.4, 0.60, -1.3),
            (24, -0.65, 0.32, -1.2),
            (49, -1.4, 0.68, -1.1),
            (67, -3.35, 1.3, 1.65),
            (85, -4.1, 1.8, 3),
            (104, -3.7, 1.9, 2.46),
            (124, -3.34, 1.4, 2.3),
            (145, -1, 0.48, -0.05),
            (158, 0.05, 0.21, -1.43),
            (181, -1.4, 0.60, -1.3),
        ]
    ),
)
leading = [
    (1, -2, -2, 0.1),
    (30, -1, -2.6, -0.5),
    (34, 2, 6, -1),
    (39, 5.5, 20, -6),
    (44, 4, 13.2, -4),
    (50, 5, 16, -4.7),
    (67, 2.6, 11.4, -2),
    (88, 3, 13, -2),
    (97, 5, 18, -7),
    (103, 2, 12, -4),
    (121, 1, 8, -4),
    (148, -0.3, -3, 1.7),
    (159, -0.5, -0.3, 0.3),
    (181, -2, -2, 0.1),
]
trailing = [
    (1, 0.9, 3, -0.5),
    (39, 1, 2.6, -0.2),
    (47, 4, -5.6, 3.6),
    (54, 2, -1.4, 2.4),
    (69, 1, 5.1, 1.5),
    (94, -1, 6.5, 2.1),
    (112, 1, 4.3, -1),
    (124, 3, 1, -2),
    (136, 5, -8, 2),
    (141, 2, -3, 1),
    (158, 0, 4, -0.5),
    (181, 0.9, 3, -0.5),
]
turn(obs["Ear · right" if other else "Ear · left"], act(leading))
turn(obs["Ear · left" if other else "Ear · right"], act(trailing))
channel(head, "Focus", [(1, 1), (39, 1), (62, 0.76), (90, 0.80), (114, 0.93), (139, 1), (181, 1)])
look = [
    (1, 0.68),
    (8, 0.64),
    (12, 0.52),
    (20, 0.43),
    (26, 0.34),
    (30, 0.71),
    (39, 0.68),
    (43, 0.94),
    (50, 0.96),
    (60, 0.78),
    (72, 0.58),
    (98, 0.58),
    (114, 0.58),
    (121, 0.24),
    (130, 0.31),
    (147, 0.42),
    (155, 0.48),
    (161, 0.74),
    (181, 0.68),
]
channel(head, "Look left", [(f, 1 - v if other else v) for f, v in look])
channel(
    head,
    "Look down",
    [
        (1, 0.88),
        (23, 0.91),
        (31, 1),
        (38, 0.9),
        (44, 0.13),
        (55, 0.05),
        (78, 0.13),
        (95, 0.04),
        (104, 0.27),
        (114, 0.28),
        (122, 1),
        (143, 1),
        (162, 0.8),
        (181, 0.88),
    ],
)
for i, name in enumerate(("Blink L", "Blink R")):
    d = i * 0.3
    channel(
        head,
        name,
        [
            (1, 0.17),
            (17, 0.20),
            (25, 0.19),
            (30, 0.32),
            (36, 0.24),
            (42, 0.06),
            (49, 0),
            (72, 0.03),
            (85, 0.04),
            (95, 0.078),
            (98 + d, 0.49),
            (100 + d, 1),
            (102.4, 1),
            (105.5 + d, 0.35),
            (112, 0.07),
            (121, 0.19),
            (135, 0.22),
            (150, 0.24),
            (164, 0.14),
            (181, 0.17),
        ],
    )

if short:
    # The sound stops mid-turn. Let her reconsider before the shoulders catch up.
    for obj in (chest, neck, joint, book):
        obj.animation_data_clear()
    turn(
        chest,
        [
            (1, 1.5, 0, 6),
            (37, 1.35, 0.2, 6),
            (54, 1.1, 0, 5),
            (66, 0.2, -0.32, -1.5),
            (82, 0.44, -0.3, -1),
            (103, 1.8, 0.2, 6.7),
            (132, 1.2, 0.18, 6),
            (181, 1.5, 0, 6),
        ],
    )
    turn(
        neck,
        [
            (1, 3.1, 0.9, 0),
            (44, 2.8, 0.2, 0),
            (61, 0.1, -1, -7),
            (72, 1, -0.2, -6.7),
            (95, 3.2, 1, 0.5),
            (181, 3.1, 0.9, 0),
        ],
    )
    turn(
        joint,
        [
            (1, 4.7, 1, -0.5),
            (37, 5, 1, 0.7),
            (49, 1.6, 0.34, -4),
            (63, -1.2, -0.7, -22.5),
            (69, -0.2, -0.3, -20.2),
            (76, 0.21, 1, -20.6),
            (96, 5.7, 0.18, 1.5),
            (105, 5.9, 0.8, -0.38),
            (126, 4.25, 1.4, 0),
            (181, 4.7, 1, -0.5),
        ],
    )
    turn(
        book,
        [
            (1, -1.4, 0.60, -1.3),
            (51, -1, 0.68, -1),
            (70, -2.76, 0.84, 1.2),
            (113, -1.1, 0.22, -1.22),
            (181, -1.4, 0.60, -1.3),
        ],
    )
    for fc in list(head.animation_data.action.fcurves):
        if "Look" in fc.data_path or "Blink" in fc.data_path:
            head.animation_data.action.fcurves.remove(fc)
    channel(
        head,
        "Look left",
        [
            (1, 0.68),
            (24, 0.35),
            (32, 0.68),
            (39, 0.7),
            (44, 0.98),
            (63, 0.74),
            (71, 0.74),
            (76, 0.28),
            (92, 0.35),
            (105, 0.76),
            (135, 0.36),
            (141, 0.72),
            (181, 0.68),
        ],
    )
    channel(
        head, "Look down", [(1, 0.88), (37, 0.91), (44, 0.08), (70, 0.12), (78, 0.95), (120, 0.91), (181, 0.88)]
    )
    for prop in ("Blink L", "Blink R"):
        channel(
            head,
            prop,
            [
                (1, 0.17),
                (32, 0.21),
                (44, 0.02),
                (68, 0.05),
                (78, 0.13),
                (82, 1),
                (83, 1),
                (89, 0.22),
                (110, 0.16),
                (181, 0.17),
            ],
        )


def secondary():
    # Compute the acceleration of two real suspension points in skull space.
    # Four warm-up loops give each damped oscillator its periodic solution.
    def rotation(ob, frame):
        from mathutils import Euler

        return np.array(
            Euler(
                tuple(
                    fc.evaluate(frame)
                    for fc in ob.animation_data.action.fcurves
                    if fc.data_path == "rotation_euler"
                ),
                "XYZ",
            ).to_matrix()
        )

    mats = []
    twists = []
    for frame in range(1, 181):
        c, n, h = (rotation(ob, frame) for ob in [chest, neck, joint])
        a = c @ n @ h
        # Compose the three pivots without repeatedly evaluating the full mesh.
        b = np.array(chest.location) - c @ np.array(chest.location)
        b += c @ (np.eye(3) - n) @ np.array(neck.location) + c @ n @ (np.eye(3) - h) @ np.array(joint.location)
        mats.append((a, b))
        nh = n @ h
        twists.append(np.degrees(np.arctan2(nh[1, 0], nh[0, 0])))

    def spring(goal, rate, damping):
        vel, pos = 0.0, 0.0
        result = []
        dt = 1 / 120
        for j in range(4):
            for target in goal:
                for _ in range(4):
                    vel += dt * (rate**2 * (target - pos) - 2 * damping * rate * vel)
                    pos += dt * vel
                if j == 3:
                    result.append(pos)
        return result

    def bake(ob, key, series):
        channel(ob, key, enumerate(list(series) + [series[0]], 1))

    def movement(point, weight):
        pos = np.asarray([m @ point + t for m, t in mats])
        acceleration = 900 * (np.roll(pos, -1, axis=0) + np.roll(pos, 1, axis=0) - pos * 2)
        return np.asarray([m.T @ (np.array([0, 0, -1]) - weight * d) for d, (m, _) in zip(acceleration, mats)])

    def sway(point, weight, rate, z):
        pull = movement(point, weight)
        return np.array(spring(np.arctan2(pull[:, 0], -pull[:, 2]), rate, z))

    for i, ctrl in enumerate(bells):
        pull = movement(np.asarray(ctrl.location), 0.0115)
        roll = spring(np.arctan2(pull[:, 0], -pull[:, 2]), 12.4 + 0.8 * i, 0.41)
        pitch = spring(np.arctan2(pull[:, 1], -pull[:, 2]), 11.7 + 0.9 * i, 0.44)
        poses = [(p * 0.56, -r * 0.76, 0) for p, r in zip(pitch, roll)]
        for f, rot in enumerate(poses + [poses[0]], 1):
            ctrl.rotation_euler = rot
            ctrl.keyframe_insert(data_path="rotation_euler", frame=f)
    lagged = spring(twists, 13.6, 0.66)
    bake(head, "Twist", np.asarray(twists) * 1.1 - np.asarray(lagged) * 0.19)
    hair = sway(np.array([0, 0.6, -0.1]), 0.035, 10.4, 0.48)
    bake(head, "Wave", np.clip(hair * 3.6, -1, 1))
    ribbon = sway(np.array([1.85, -1.49, 0.52]), 0.0118, 14.5, 0.42)
    bake(head, "Satin", np.clip(ribbon * 2.75, -1, 1))
    for ob in list(scene.objects):
        if ob.name.startswith(
            (
                "Satin · dark tie",
                "Satin · pearl pendant",
                "Satin · toggle",
                "Satin · night train",
                "Satin · ivory",
            )
        ):
            base = data(ob)
            u = smooth((-base[:, 2] + 34) / 275)
            amend(
                ob,
                "Trailing silk",
                base + u[:, None] ** 2 * np.array([33, -5, -1]),
                "t",
                [("t", head, "Satin")],
            )
    # Neck tapers into the skull. The base stays in the collar.
    nape = obs["Neck · nape"]
    base = data(nape)
    u = smooth((base[:, 2] + 269) / 95)
    for j, axis in enumerate(np.eye(3)):
        positions = []
        d = (np.array(joint.location) - np.array(neck.location)) * 100
        for f in range(1, 181):
            shift = (rotation(neck, f) - np.eye(3)) @ d
            positions.append(shift[j] / 20)
        prop = "Nape " + str(j)
        bake(head, prop, positions)
        amend(nape, prop, base + 20 * u[:, None] * axis, "t", [("t", head, prop)])


secondary()
for f, label in [
    (1, "Read"),
    (31, "Ear"),
    (43, "Glance"),
    (56, "Neck"),
    (81, "Listen"),
    (101, "Blink"),
    (120, "Page"),
    (155, "Find the line"),
]:
    scene.timeline_markers.new(label, frame=f)
scene.frame_set(1)
if args.save:
    bpy.context.preferences.filepaths.save_version = 0
    name = {"listen": "GLM-Reading", "other": "Reverse", "hesitate": "Interrupted"}[args.take]
    bpy.ops.wm.save_as_mainfile(filepath=str(out / (name + ".blend")), compress=True)
if args.preview:
    scene.render.film_transparent = False
    for f in map(int, args.preview.split(",")):
        scene.frame_set(f)
        scene.render.filepath = str(out / args.draft / f"{f:04d}.png")
        print("Read", f, orbit["Angle"], flush=True)
        bpy.ops.render.render(write_still=True)
