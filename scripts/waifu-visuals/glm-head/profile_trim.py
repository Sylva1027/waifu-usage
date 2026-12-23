"""Reseat the asymmetric bow and comb the cheek locks back around the ear."""

from math import cos, radians, sin

import bpy
from mathutils import Vector
from profile_face import coords, data, driver, ramp, sculpt, smooth
from studio import scale


def adjust(ob, front, back=None):
    sculpt(ob, "Turn • ribbon side", front, ramp("-view", 22, 88))
    if back is not None:
        sculpt(ob, "Turn • far side", back, ramp("view", 22, 73))


def bell_swivels():
    # Let the pierced shells turn on the two suspension loops without
    # interpolating a sphere between two rotated shapes.
    group = bpy.data.collections["07 | Z · double bells"]
    for i, label in enumerate(("Suzune I ·", "Suzune II ·")):
        objs = [ob for ob in group.objects if ob.name.startswith(label) and "braided cord" not in ob.name]
        eye = data(bpy.data.objects[label + " eyelet"]).mean(axis=0)
        swivel = bpy.data.objects.new(label + " spindle", None)
        group.objects.link(swivel)
        swivel.empty_display_size = 0.07
        swivel.parent = objs[0].parent
        swivel.matrix_parent_inverse = objs[0].matrix_parent_inverse.copy()
        swivel.location = Vector(eye * scale)
        bpy.context.view_layer.update()
        for ob in objs:
            ob.parent = swivel
            ob.matrix_parent_inverse = swivel.matrix_world.inverted()
        driver(swivel.driver_add("rotation_euler", 2), f"{radians(65 if i else 78)}*{ramp('-view', 10, 100)}")
        near = (90, 134, -16) if i else (115, 84, 9)
        far = (-42, 135, 0)
        for j in range(3):
            expression = f"{swivel.location[j]} + ({near[j]}*{ramp('-view', 22, 88)} + {far[j]}*{ramp('view', 22, 73)})*0.01"
            driver(swivel.driver_add("location", j), expression)


def accessories():
    bell_swivels()
    for ob in bpy.data.collections["07 | Z · double bells"].objects:
        if ob.type not in ("MESH", "CURVE"):
            continue
        x, p, z = data(ob).T
        y = -p
        v = 400 - z
        name = ob.name
        # Rotate the clasp around the temporal bone. The bow lobes open
        # towards the back; the hanging ties sit behind the two cords.
        phi = radians(54)
        c, s = cos(phi), sin(phi)
        dx = x - 199
        dp = y - 219
        a = 242 + c * dx + s * dp
        b = 148 - s * dx + c * dp
        h = v - 13
        if name.startswith("Suzune"):
            second = name.startswith("Suzune II")
            if "braided cord" not in name:
                continue
            shift = smooth((v - 355) / 155)
            a = x + 41 + shift * (49 if second else 74)
            b = y - 66 - shift * (68 if second else 18)
            h = v - 13 + shift * (29 if second else 4)
        elif name.startswith(("Satin · dark tie", "Satin · pearl", "Satin · toggle")):
            t = smooth((v - 370) / 174)
            a += 66 + 58 * t
            b -= 9 + 10 * t
            h += t * 12
        elif name.startswith(("Satin · night", "Satin · ivory")):
            t = smooth((v - 356) / 153)
            a += t * 113
            b -= 19 * t
        elif name.startswith(("Satin · fluttering", "Satin · folded", "Satin · side loop")):
            t = smooth((v - 358) / 121)
            a += 42 * t
            b -= 40 * t
        elif name.startswith(("Satin · lapis", "Satin · temple")):
            t = smooth((v - 353) / 62)
            a += 24 * t
            b -= 45 * t
        # On the opposite side the ornament trails behind the far temple,
        # crossing the silhouette higher than the mouth.
        trailing = smooth((v - 298) / 225)
        dx2 = x - 42 * smooth((v - 262) / 170)
        dy2 = y - 105 * trailing - 30 * smooth((v - 260) / 93)
        if name.startswith("Suzune"):
            dy2 = y - 30 - 105 * smooth((v - 325) / 185)
        adjust(ob, coords(a, h, b), coords(dx2, v, dy2))
    gusset = bpy.data.objects["Gusset • under clasp"]
    # Keep the backing entirely behind the enamel face, including mid-turn.
    x, p, z = data(gusset).T
    inset = coords(178 + (x - 200) * 0.6, 400 - z, 140 + (-p - 163) * 0.55)
    gusset.data.vertices.foreach_set("co", (inset * scale).astype("float32").ravel())
    for ob in bpy.data.collections["06 | Eye mask"].objects:
        if ob.type not in ("MESH", "CURVE") or ob == gusset or ob.name.startswith("Elastic"):
            continue
        x, p, z = data(ob).T
        v = 400 - z
        bend = smooth((v - 178) / 172)
        edge = smooth((abs(x) - 85) / 107)
        # Tuck lower lace against the forehead to avoid the visor overhang.
        y = -p - 26 * bend + 10 * edge
        gather = smooth((197 - v) / 59) if ob.name.startswith(("Lace • raised", "Lace • piping")) else 0
        sculpt(
            ob,
            "Mask • contour",
            coords(x, v - 6 * bend + 9 * gather, y + 12 * gather),
            ramp("abs(view)", 20, 84),
        )


def groom():
    for ob in bpy.context.scene.objects:
        name = ob.name
        if ob.type not in ("MESH", "CURVE"):
            continue
        if ob.parent and ob.parent.name.startswith("Ear ·"):
            x, p, z = data(ob).T
            v = 400 - z
            if ob.parent.name.endswith("left"):
                # The laid-back ear turns up around its base as it comes forward.
                t = smooth((-x - 186) / 235)
                sculpt(
                    ob, "Ear • open forward", coords(x + 17 * t, v - 71 * t, -p + 15 * t), ramp("view", 14, 85)
                )
            else:
                t = smooth((x - 178) / 211)
                sculpt(ob, "Ear • follow crown", coords(x, v + 45 * t, -p - 18 * t), ramp("view", 24, 85))
        if name.startswith("Mantle • Fold"):
            x, p, z = data(ob).T
            v = 400 - z
            sculpt(
                ob, "Fold • clear cord", coords(x - 23 * smooth((v - 392) / 117), v, -p), ramp("-view", 17, 77)
            )
        if name.startswith("Brow "):
            x, p, z = data(ob).T
            sculpt(
                ob,
                "Brow • under temple",
                coords(x * 0.92, 400 - z, -p - 23),
                ramp("view" if name.endswith("1") else "-view", 23, 53),
            )
        if name.startswith("Flick • outer"):
            x, p, z = data(ob).T
            v = 400 - z
            t = smooth((v - 560) / 195)
            sculpt(ob, "Curve • nape", coords(x + 85 * t, v + 69 * t, -p + 29 * t), ramp("abs(view)", 12, 77))
        if not name.startswith(
            (
                "Left •",
                "Right •",
                "Loose lock",
                "Curl •",
                "Far ",
                "Sweep",
                "Bangs •",
                "Cheek •",
                "Ringlet",
                "Fringe •",
            )
        ):
            continue
        x, p, z = data(ob).T
        v = 400 - z
        y = -p
        fall = smooth((v - 392) / 122)
        # Carry the cheek curls round the expanded jaw, so the centre of a
        # lock cannot drop below the skin and leave its tip detached.
        if name.startswith("Left • cheek"):
            f = smooth((v - 467) / 89)
            sculpt(ob, "Cheek • clearance", coords(x - 37 * f, v, y + 12 * f), ramp("view", 10, 43))
            sculpt(ob, "Cheek • sweep", coords(x - 21 * f, v, y - 19 * f - 13 * fall), ramp("view", 41, 82))
        elif name.startswith("Right • cheek"):
            f = smooth((v - 473) / 108)
            sculpt(ob, "Cheek • clearance", coords(x + 57 * f, v, y + 10 * f), ramp("-view", 17, 56))
            sculpt(ob, "Cheek • sweep", coords(x + 41 * f, v, y - 50 * fall - 19 * f), ramp("-view", 40, 83))
            sculpt(ob, "Cheek • tuck", coords(x - 9 * fall, v, y - 24 * fall), ramp("view", 22, 73))
        elif name.startswith(("Right •", "Loose lock • right", "Curl • right")):
            side = fall * (38 + 49 * smooth((v - 457) / 137))
            adjust(ob, coords(x + 11 * fall, v + 3 * fall, y - side), coords(x - 9 * fall, v, y - 24 * fall))
        elif name.startswith(
            ("Left •", "Ringlet", "Cheek •", "Loose lock • near", "Loose lock • neck", "Loose lock • arc")
        ):
            adjust(ob, coords(x, v, y - 7 * fall), coords(x, v, y - 32 * fall))
        elif name.startswith(("Bangs", "Sweep", "Far ", "Fringe •")):
            a = smooth((v - 350) / 130)
            sculpt(ob, "Bangs • open corner", coords(x, v - 9 * a, y + 5 * a), ramp("abs(view)", 20, 78))


def build():
    accessories()
    groom()
