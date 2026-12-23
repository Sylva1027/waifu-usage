"""Bind the portrait's eyelids and iris on the turning cheek surface."""

import bpy
import expression
import numpy as np
import studio
from face import spot
from profile_face import cross, heights, sections, smooth
from studio import CENTRE, YAW, A, B, scale


def matrix_angle(control, head, camera):
    # The camera's positive local Z (toward viewer) in skull coordinates.
    # Read world matrix columns, including rotations inherited from the spine.
    fc = control.driver_add('["Angle"]')
    for i, (obj, j) in enumerate(((head, 0), (head, 1), (camera, 2))):
        for k in range(3):
            var = fc.driver.variables.new()
            var.name = "abc"[i] + str(k)
            var.type = "SINGLE_PROP"
            var.targets[0].id = obj
            var.targets[0].data_path = f"matrix_world[{j}][{k}]"
    fc.driver.expression = "atan2(-(a0*c0+a1*c1+a2*c2),-(b0*c0+b1*c1+b2*c2))*57.29577951308232"


def bind(key, formula, props):
    d = key.driver_add("value").driver
    for name, ob, prop in props:
        var = d.variables.new()
        var.name = name
        var.type = "SINGLE_PROP"
        var.targets[0].id = ob
        var.targets[0].data_path = f'["{prop}"]'
    d.expression = formula


def shape(obj, name, points):
    key = obj.shape_key_add(name=name, from_mix=False)
    key.data.foreach_set("co", np.ascontiguousarray(points * scale, dtype=np.float32).ravel())
    return key


def vertices(key):
    a = np.empty(len(key.data) * 3, dtype=np.float32)
    key.data.foreach_get("co", a)
    return a.reshape(-1, 3).astype(float) / scale


def irises(group, side):
    """Reconstruct the part of the iris cropped in the design portrait.

    Use one continuous disk with a painted limbal ring. Both eyes use the
    same unforeshortened geometry, including the pupil and catchlights.
    """
    for ob in list(group.objects):
        keys = ob.data.shape_keys
        if keys and keys.key_blocks[-1].name.startswith("Look left"):
            bpy.data.objects.remove(ob, do_unlink=True)
    studio.section(group.name)
    studio.use("GLM • Head")
    initial = set(group.objects)
    cx = 625.5 if side > 0 else 436.7
    width = 83 if side > 0 else 109.4
    cy = 508.5
    rows, cols = 46, 96
    phi, r = np.meshgrid(np.arange(cols) * (2 * np.pi / cols), np.linspace(0.001, 1, rows))
    x, y = (r * np.cos(phi)).ravel(), (r * np.sin(phi)).ravel()
    r = r.ravel()
    table = np.array(
        [studio.col(c) for c in ("#100b16", "#211a2c", "#443952", "#715c79", "#ac96b2", "#dfc9d3", "#e5d1dc")]
    )
    gradient = np.column_stack([np.interp(y, [-1, -0.53, -0.05, 0.09, 0.39, 0.69, 1], col) for col in table.T])

    def tint(color, weight):
        gradient[:] += (studio.col(color) - gradient) * weight[:, None]

    tint("#efdded", 0.30 * np.exp(-(((y - 0.07 - 0.15 * x * x) / 0.075) ** 2)))
    tint("#ffe5ea", 0.65 * np.exp(-2 * x * x - ((y - 0.72) / 0.37) ** 2))
    tint("#21192c", 0.52 * smooth((np.abs(x) - 0.53) / 0.47))
    tint("#160e22", smooth((r - 0.926) / 0.055))
    u, v = cx + width * 0.284 * x, cy + 34.8 * y
    studio.model(
        "Iris • violet glass", list(zip(u, v, np.zeros_like(u))), studio.quads(rows, cols, True), gradient
    )

    def paint(name, x, y, w, h, color, angle=0):
        spot(name, cx + width * x, cy + y, width * w, h, lambda *_: 0, color, angle)

    paint("Pupil", 0, 0, 0.048, 9, "#302538", side * 0.11)
    paint("Pupil • half shade", 0.003, 3.8, 0.039, 4.7, "#56435b", side * 0.11)
    paint("Glint • moon", 0.043, -10.4, 0.053, 3.9, "#ffffff", -0.15)
    paint("Glint • pin", 0.035, -4.6, 0.011, 1.43, "#ffffff")
    paint("Glint • lower", -0.202, 12.4, 0.042, 1.92, "#fffaff", -0.32)
    return set(group.objects) - initial


def project(ob, side, positions, angle, gaze=None, down=0):
    """Lay the portrait layers onto one pair of fixed sockets in skull space."""
    x, p, v = positions[:, 0], -positions[:, 1], 400 - positions[:, 2]
    u = CENTRE + A * x + B * p
    right = side > 0
    center, width = (625.5, 83) if right else (436.7, 109.4)
    # Undo the unequal perspective and original gaze of the reference drawing.
    # Reuse the artwork at rest for every look, including the glints and ink.
    if gaze is not None:
        f = (u - center) / width + (0.5 - gaze) * 0.26 - side * down * 0.038
        if ob.name.startswith("Pupil"):
            extra = 1.54 if "shade" in ob.name else 1.33
        elif ob.name.startswith("Glint"):
            extra = 2.10
        else:
            extra = 0.69
        v = v + down * 8.3
        # Tuck the hidden arc under the lower lid.
        v = np.minimum(v, 538 - 24 * f**2)
    else:
        f = (u - center) / width
        dome = 0.52 + 4.3 * np.maximum(
            0.015, 1 - ((u - (630 if right else 460)) / (50 if right else 65)) ** 2 - ((v - 516) / 50) ** 2
        )
        extra = -B * x + A * p - expression.face_section(u, v)[0] - dome
        if ob.name.startswith(("Eyelid", "Wing", "Lash")):
            extra = np.clip(extra, 5.2, 8.2) + 5 * smooth((side * f - 0.29) / 0.46)

    # Invert the horizontal ellipse of the animated jaw ring. Keep its actual
    # depth, but do not let the view corrective drag the eyes with it.
    t = smooth((abs(angle) - 15) / 43)
    cx, rx, cz, rz = cross(v)
    width3d, front, depth = (np.interp(v, heights, col) for col in sections)
    x0 = (A * (cx - CENTRE) - B * cz) * (1 - t)
    sin_coef = (A * A * rx + B * B * rz) * (1 - t) + width3d * t
    cos_coef = A * B * (rx - rz) * (1 - t)
    target = 182 * np.sin(side * 0.534 + 0.64 * f)
    theta = np.arcsin(np.clip((target - x0) / np.hypot(sin_coef, cos_coef), -0.99, 0.99)) - np.arctan2(
        cos_coef, sin_coef
    )
    az = theta + YAW
    old = B * (cx - CENTRE + rx * np.sin(az)) + A * (cz + rz * np.cos(az))
    surface = (1 - t) * old + t * (front - depth + depth * np.cos(theta))

    # Tuck the whole stack under the temple at grazing incidence. Never
    # displace the distant pupil separately from its eyelids.
    incidence = np.abs(np.degrees(theta) + angle)
    padding = 0.55 + 4.1 * np.maximum(0.015, 1 - (f / 0.61) ** 2 - ((v - 516) / 50) ** 2) + extra
    if side * angle > 0:
        # Flatten the orbital dome evenly as it approaches the contour.
        padding = padding * (1 - 0.58 * smooth((abs(angle) - 20) / 21))
        # The near edge of the bridge hides the inner canthus before the
        # iris disappears. Close the aperture from both sides, leaving
        # the iris itself in place. Keep the far corner on the silhouette.
        bridge = abs(angle) + (0.52 - side * f) * 18.5 + 1.6 * np.minimum(2, ((v - 508) / 28) ** 2) - 0.6
        incidence = np.maximum(incidence, 79 + 1.38 * (bridge - 57))
    padding = padding * (1 - smooth((incidence - 70) / 14)) - 6 * smooth((incidence - 78) / 13)
    return np.column_stack((target + np.sin(theta) * padding, -surface - np.cos(theta) * padding, 400 - v))


def rig(head, orbit, angles):
    for key in ["Blink L", "Blink R", "Look left", "Look down"]:
        head[key] = 0.0
        head.id_properties_ui(key).update(min=0.0, max=1.0)
    weights = []
    for i, a in enumerate(angles):
        # Take the weight from a neighbouring view only.
        terms = ["1"]
        if i:
            terms.append(f"(t-({angles[i - 1]}))/{a - angles[i - 1]}")
        if i + 1 < len(angles):
            terms.append(f"({angles[i + 1]}-t)/{angles[i + 1] - a}")
        prop = f"Socket {a:+}"
        orbit[prop] = 0.0
        d = orbit.driver_add(f'["{prop}"]').driver
        v = d.variables.new()
        v.name = "t"
        v.type = "SINGLE_PROP"
        v.targets[0].id = orbit
        v.targets[0].data_path = '["Angle"]'
        d.expression = "max(0,min(" + ",".join(terms) + "))"
        weights.append((a, prop))
    for side, tag, blink in ((-1, "Near", "Blink L"), (1, "Far", "Blink R")):
        group = bpy.data.collections["01c | Eyes · " + tag]
        for ob in group.objects:
            ob.shape_key_clear()
        expression.rig_eye(head, side > 0)
        glass = irises(group, side)
        for ob in list(group.objects):
            keys = ob.data.shape_keys
            gaze = ob in glass
            poses = []
            if keys:
                blocks = keys.key_blocks
                steps = len(blocks) - 1
                for j in range(3):
                    q = steps * j / 2
                    i = int(q)
                    poses.append(
                        vertices(blocks[i]) * (1 - (q - i)) + vertices(blocks[min(i + 1, steps)]) * (q - i)
                    )
                ob.shape_key_clear()
            else:
                from profile_face import data

                poses = [data(ob)] * (7 if gaze else 1)
            ob.shape_key_add(name="Basis", from_mix=False)
            for a, prop in weights:
                mix = [("w", orbit, prop)]
                if len(poses) > 1:
                    mix.append(("u", head, "Look left" if gaze else blink))
                for i, points in enumerate(poses):
                    look = i / (len(poses) - 1) if gaze else None
                    f = project(ob, side, points, a, look)
                    k = shape(ob, f"{a:+}° · {i}", f)
                    formula = f"w*max(0,1-abs({len(poses) - 1}*u-{i}))" if len(poses) > 1 else "w"
                    bind(k, formula, mix)
                    if gaze:
                        delta = project(ob, side, points, a, look, 1) - f
                        key = shape(
                            ob, f"{a:+}° · {i} down", vertices(ob.data.shape_keys.key_blocks[0]) + delta
                        )
                        bind(key, formula + "*d", mix + [("d", head, "Look down")])
