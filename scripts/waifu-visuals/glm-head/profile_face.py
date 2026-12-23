"""Corrective shapes for the GLM portrait's round cheeks and eye sockets.

Coordinates here are true lateral (x), down (v), anterior (p). Eye outlines,
iris, highlights and facial marks sit on the same ring surface as the jaw.
"""

import bpy
import numpy as np
from face import rings
from studio import CENTRE, YAW, A, B, interpolate, scale

# Height, half breadth, forward tangent, sagittal radius. Preserve cheek volume
# well below the corner of the mouth. Taper gently into the chin.
silhouette = [
    (186, 0.4, -0.3, 0.5),
    (213, 106, 91, 105),
    (269, 164, 144, 155),
    (353, 192, 193, 195),
    (414, 198, 210, 205),
    (465, 195, 212, 202),
    (489, 191, 212, 196),
    (522, 183, 214, 187),
    (546, 175, 216, 177),
    (564, 161, 214, 164),
    (577, 148, 211, 149),
    (590, 132, 204, 134),
    (600, 117, 197, 117),
    (610, 99, 187, 96),
    (621, 76, 168, 63),
    (628, 46, 149, 34),
    (630, 28, 140, 20),
    (631, 0.03, 124, 0.05),
]
heights = np.linspace(186, 631, 1781)
sections = np.asarray([interpolate(silhouette, h) for h in heights]).T
original = np.asarray([interpolate(rings, h) for h in heights]).T


def data(obj):
    raw = obj.data.vertices if obj.type == "MESH" else obj.data.splines[0].points
    return np.asarray([tuple(p.co[:3]) for p in raw]) / scale


def coords(x, v, p):
    return np.column_stack((x, -p, 400 - v))


def smooth(t):
    f = np.clip(t, 0, 1)
    return f * f * (3 - 2 * f)


def driver(channel, expr):
    d = channel.driver
    var = d.variables.new()
    var.name = "view"
    var.type = "SINGLE_PROP"
    var.targets[0].id = bpy.data.objects["Orbit • azimuth"]
    var.targets[0].data_path = '["Angle"]'
    d.expression = expr


def sculpt(obj, name, shape, expression):
    if not obj.data.shape_keys:
        obj.shape_key_add(name="Basis", from_mix=False)
    key = obj.shape_key_add(name=name, from_mix=False)
    key.data.foreach_set("co", np.ascontiguousarray(shape * scale, dtype=np.float32).ravel())
    driver(key.driver_add("value"), expression)


def ramp(value, a, b):
    t = f"min(1,max(0,({value}-{a})/{b - a}))"
    return f"{t}*{t}*(3-2*{t})"


def cross(v):
    return tuple(np.interp(v, heights, col) for col in original)


def old(u, v):
    cx, rx, cz, rz = cross(v)
    return cz + rz * np.sqrt(1 - np.clip((u - cx) / rx, -0.99999, 0.99999) ** 2)


def skin(angle, v, padding=0.0, tip=1.0):
    width, front, depth = (np.interp(v, heights, col) for col in sections)
    x = (width + padding) * np.sin(angle)
    nose = tip * 7.4 * np.exp(-((x / 19.5) ** 2) - ((v - 545) / 11.0) ** 2)
    p = front - depth + (depth + padding) * np.cos(angle) + nose * np.clip(np.cos(angle) * 2, 0, 1)
    return coords(x, v, p)


def head():
    obj = bpy.data.objects["Face • cheeks and jaw"]
    co = data(obj)
    v = 400 - co[:, 2]
    meridian = np.tile(np.arange(224) * 2 * np.pi / 224, len(v) // 224) - YAW
    cheek = skin(meridian, v, tip=0.25)
    sculpt(obj, "Malar volume", cheek, ramp("abs(view)", 15, 58))
    sculpt(obj, "Nose profile", co + skin(meridian, v) - cheek, ramp("abs(view)", 67, 86))
    # Soften the rude grazing-angle outline, especially on the short nose.
    mat = obj.data.materials[0].copy()
    mat.name = "Cheek • contour"
    obj.data.materials[0] = mat
    node = next(x for x in mat.node_tree.nodes if x.type == "MAP_RANGE")
    for i, value in [(1, 0.114), (2, 0.167)]:
        plug = node.inputs[i]
        driver(
            plug.driver_add("default_value"),
            f"{plug.default_value} + ({value}-{plug.default_value})*{ramp('abs(view)', 18, 58)}",
        )


def samples(ob, fn, angles):
    for sign in (-1, 1):
        for i in range(1, len(angles)):
            prev, here = angles[i - 1 : i + 1]
            weight = f"min(1,max(0,({sign}*view-{prev})/{here - prev}))"
            if i < len(angles) - 1:
                after = angles[i + 1]
                weight = f"min({weight},max(0,({after}-{sign}*view)/{after - here}))"
            sculpt(ob, f"Turn {sign * here:+}°", fn(sign, here), weight)


def eye(ob, right):
    base = data(ob)
    x, p, v = base[:, 0], -base[:, 1], 400 - base[:, 2]
    u = CENTRE + A * x + B * p
    d = -B * x + A * p
    sign = 1 if right else -1
    center = 625 if right else 438
    width = 84 if right else 109
    ink = ob.data.materials[0].name.rsplit("#", 1)[-1]
    iris = ob.name.startswith(("Iris", "Pupil", "Glint")) or ink in ("140d1c", "150f20", "120b17", "24101c")
    wing = ob.name.startswith(("Eyelid", "Wing", "Lash"))
    cx = 630 if right else 460
    radius = 50 if right else 65
    dome = 0.52 + 4.3 * np.maximum(0.015, 1 - ((u - cx) / radius) ** 2 - ((v - 516) / 50) ** 2)
    extra = np.clip(d - old(u, v) - dome, 0.08, 4.8)
    if wing:
        extra = np.maximum(extra, 3.2)
    cx0, rx0, _, _ = cross(v)
    rest = np.arcsin(np.clip((u - cx0) / rx0, -1, 1)) - YAW

    def target(side, view):
        near = side != sign
        profile = smooth((view - 38) / 50)
        remodel = smooth((view - 15) / 43)
        pose = smooth((view - 15) / 27)
        # Center the gaze with the change in head orientation. Offset on the
        # sphere, never translate the eyeball through the cheek.
        delta = ((-23.6 if right else -24.5) if side < 0 else (-2.5 if right else -8.5)) * pose if iris else 0.0
        if iris and not near:
            delta -= sign * 13 * smooth((view - 36) / 20)
        if iris and right and near:
            delta = delta + 0.131 * (v - 511) * pose
        f = sign * (u + delta - center) / width
        if near:
            degrees = 32 + 9.9 * profile
            half = 18.4 + 1.7 * profile
        else:
            degrees = 21 + 24 * smooth((view - 38) / 21)
            half = 16.8
        orb = np.radians(sign * (degrees + f * (2 * half)))
        angle = rest + (orb - rest) * pose
        y = v.copy()
        y += profile * (2.5 * f - 1.25) if near else 1.8 * f * pose
        if iris and side < 0:
            y -= pose * 3.5 * smooth((511 - y) / 22)
        lift = dome + extra
        if iris:
            newdome = 0.52 + 4.3 * np.maximum(
                0.015, 1 - ((u + delta - cx) / radius) ** 2 - ((y - 516) / 50) ** 2
            )
            lift = newdome + extra + 0.32
            if ink in ("140d1c", "150f20", "120b17", "24101c"):
                lift += 0.25
        if wing and near:
            lift += 7 * smooth((f - 0.29) / 0.46)
        if not near:
            # The far corner tucks under the temple; the lid vanishes around
            # the face before the rear of its curved patches become visible.
            incidence = np.degrees(np.abs(angle)) + view
            tangent = smooth((incidence - 57) / 25)
            lift = (
                lift * (1 - tangent) - 0.25 * smooth((incidence - 78) / 6) - 5 * smooth((incidence - 81) / 14)
            )
        shape = skin(angle, y, lift)
        # Follow the source cranium through the transition from the hero pose.
        sx, rx, sz, rz = cross(y)
        t = angle + YAW
        a = sx + np.sin(t) * (rx + lift) - CENTRE
        b = sz + np.cos(t) * (rz + lift)
        broad = coords(A * a - B * b, y, B * a + A * b)
        projected = broad + (shape - broad) * remodel
        return base + (projected - base) * smooth((view - 15) / 19)

    samples(ob, target, [15, 19, 23, 27, 31, 35, 40, 43, 45, 47, 49, 51, 53, 55, 58, 62, 66, 70, 75, 82, 90])


def accent(ob):
    base = data(ob)
    x, p, v = base[:, 0], -base[:, 1], 400 - base[:, 2]
    u = CENTRE + A * x + B * p
    smile = ob.name.startswith("Smile")
    nose = ob.name.startswith("Nose")
    side = 1 if u.mean() > 540 else -1

    def target(s, view):
        shape = smooth((view - 15) / 43)
        profile = smooth((view - 42) / 46)
        if smile:
            a = np.radians((u - 540) * (0.36 + 0.152 * profile) - s * (1 + 36 * profile))
            y = v - profile * (1.2 + np.abs(u - 540) * 0.032)
            lift = 1.24 if "stroke" in ob.name else 0.5
        elif nose:
            a = np.radians((u - 545) * 0.29 - s * 2.8 * profile)
            y = v
            lift = 0.6 - 3 * smooth((view - 57) / 25)
        else:
            a = np.radians((u - (625 if side > 0 else 438)) * 0.37 + side * (32 + 12 * profile))
            y = v
            lift = 0.59 if s != side else 0.4 - 4 * smooth((view - 34) / 26)
        if not (smile or nose):
            cx, rx, cz, rz = cross(y)
            initial = np.arcsin(np.clip((u - cx) / rx, -1, 1)) - YAW
            theta = initial + (a - initial) * shape
            az = theta + YAW
            du = cx + (rx + lift) * np.sin(az) - CENTRE
            d = cz + (rz + lift) * np.cos(az)
            p0 = coords(A * du - B * d, y, B * du + A * d)
            return p0 + (skin(theta, y, lift) - p0) * shape
        t = skin(a, y, lift, 0.25 + 0.75 * smooth((view - 67) / 19))
        return base + (t - base) * shape

    samples(ob, target, list(range(15, 91, 3)))


def build():
    head()
    for ob in bpy.context.scene.objects:
        if ob.name.startswith("Ear • side"):
            x, p, z = data(ob).T
            sculpt(ob, "Nest beneath the hair", coords(x * 0.81, 400 - z, -p - 18), ramp("abs(view)", 15, 45))
    for tag in ["Near", "Far"]:
        group = bpy.data.collections["01c | Eyes · " + tag]
        for obj in group.objects:
            eye(obj, tag == "Far")
    for obj in bpy.data.collections["01b | Expression"].objects:
        if obj.name.startswith(("Smile", "Blush", "Nose")):
            accent(obj)
