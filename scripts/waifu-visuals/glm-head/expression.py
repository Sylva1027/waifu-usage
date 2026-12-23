"""Surface-conforming gaze and lids on the existing GLM head.

U is horizontal, V runs down the upright face, D is the distance towards
the portrait camera. All curves and skin are in the same local 3-D frame.
"""

import bpy
import numpy as np
import studio
from face import complexion, rings
from studio import CENTRE, A, B, blend, interpolate, scale

# Re-evaluate curved face sections at sub-pixel intervals, including during a saccade.
_heights = np.linspace(398, 625, 1136)
_sections = np.array([interpolate(rings, v) for v in _heights]).T


def local_points(obj):
    data = obj.data.vertices if obj.type == "MESH" else obj.data.splines[0].points
    x, y, z = np.array([tuple(p.co[:3]) for p in data]).T / scale
    return np.array([CENTRE + A * x - B * y, 400 - z, -B * x - A * y])


def coordinates(u, v, d):
    x = u - CENTRE
    return np.stack((A * x - B * d, -B * x - A * d, 400 - v), axis=-1).reshape(-1, 3) * scale


def face_section(u, v):
    cx, rx, cz, rz = (np.interp(v, _heights, a) for a in _sections)
    co = np.sqrt(1 - np.clip((u - cx) / rx, -0.999, 0.999) ** 2)
    return cz + rz * co, co


def shapes(obj, control, channel, points, count):
    """Adjacent samples crossfade, so the points stay on the convex surface.

    Only simple driver expressions are stored. The .blend does not run Python
    callbacks, need the model-building scripts or depend on their paths.
    """
    obj.shape_key_add(name="Basis", from_mix=False)
    for i in range(count + 1):
        values = points(i / count).astype(np.float32).ravel()
        key = (
            obj.data.shape_keys.key_blocks[0]
            if not i
            else obj.shape_key_add(name=f"{channel} {i}/{count}", from_mix=False)
        )
        assert len(key.data) * 3 == len(values), obj.name
        key.data.foreach_set("co", values)
        if not i:
            continue
        driver = key.driver_add("value").driver
        var = driver.variables.new()
        var.name = "input_value"
        var.type = "SINGLE_PROP"
        var.targets[0].id = control
        var.targets[0].data_path = f'["{channel}"]'
        driver.expression = f"max(0,1-abs(input_value*{count}-{i}))"


def boundaries(obj, columns):
    u, v, _ = local_points(obj)
    x = u[:columns]
    top = v[:columns]
    base = v[-columns:]
    return lambda s: np.interp(s, x, top), lambda s: np.interp(s, x, base)


def rig_eye(control, far):
    tag = "Far" if far else "Near"
    group = bpy.data.collections["01c | Eyes · " + tag]
    records = list(group.objects)
    white = next(ob for ob in records if ob.name.startswith("Eye white"))
    lash = next(ob for ob in records if ob.name.startswith("Eyelid"))
    _, lower = boundaries(white, 56)
    upper, line = boundaries(lash, 56)
    center = 624 if far else 438
    channel = "Blink R" if far else "Blink L"
    span = (583.8, 667.2) if far else (381.85, 491.6)
    radius = 50 if far else 65
    eyeball = 630 if far else 460

    def dome(u, v):
        h = 1 - ((u - eyeball) / radius) ** 2 - ((v - 516) / 50) ** 2
        return face_section(u, v)[0] + 0.52 + 4.3 * np.maximum(0.015, h)

    def seam(u):
        # A relaxed convex sweep. The inner and outer canthi stay much higher
        # than the center, which meets the slightly raised lower lid.
        x = (u - center) / (45 if far else 55)
        return 529.5 - (17 if far else 19) * x * x + (-3.8 if far else 4.8) * x

    def opening(u, t):
        a = line(u) - 3.4
        b = lower(u)
        # Stop at the original opening near both corners.
        shut = np.maximum(a - 2, np.minimum(b - 1, seam(u)))
        return a + (shut - a) * t, b + (shut - b) * t

    # The iris and highlights travel over the dome at constant size.
    # The moving lids themselves occlude them. No scaling of the pupils.
    for ob in records:
        name = ob.name
        color = ob.data.materials[0].name
        ink = color.rsplit("#", 1)[-1]
        u, v, d = local_points(ob)
        if name.startswith(("Iris", "Pupil", "Glint")) or ink in ("140d1c", "150f20", "120b17", "24101c"):
            layer = d - dome(u, v)
            if name.startswith("Iris"):
                layer[:] = 0.72
            elif name.startswith("Pupil"):
                layer += 0.22
            elif name.startswith("Glint"):
                layer[:] = 2.25
            else:
                layer[:] = 1.05

            def look(f):
                delta = (23.2 if far else 30.0) * f
                x = u - delta
                y = v - 3.1 * f + 1.9 * f * f
                # Restore the outer rim that is cropped in the right-looking portrait.
                if name.startswith("Iris") or ink in ("140d1c", "150f20", "120b17", "24101c"):
                    bottom = lower(u)
                    weight = np.clip((v - 512) / np.maximum(bottom - 512, 1), 0, 1)
                    y = y + (lower(x) - y + 1.15) * weight**3 * f
                    y -= f * np.clip((507 - v) / 14, 0, 1) * 8.4
                    # The far outer line follows the silhouette of the iris.
                    if ink == "150f20":
                        x -= f * np.interp(v, [492, 505, 515, 525, 536], [0.6, -1.0, -1.5, -0.8, -1.0])
                return coordinates(x, y, dome(x, y) + layer)

            shapes(ob, control, "Look left", look, 10)
        elif name.startswith(("Wing", "Eyelid", "Lash")):
            iswing = name.startswith("Wing") or ink == "2a0c12"

            def fold(t):
                a, b = upper(u), line(u)
                mid = (a + b) * 0.5
                amt = np.clip((u - span[0] + 14) / 21, 0, 1) * np.clip((span[1] + 14 - u) / 21, 0, 1)
                # Carry the eyeliner into a fine, gently curved closed eyelid.
                centerline = seam(np.clip(u, *span))
                edge = np.clip((u - span[1] if far else span[0] - u), 0, 40)
                close = (centerline - 2.2) - 0.22 * edge
                close = (1 - amt) * np.minimum(close, 507 - 0.11 * edge) + amt * close
                width = (v - mid) * 0.54
                if iswing:
                    width = (v - mid) * 0.16 + 1
                y = v + (close + width - v) * t
                # Keep the tips clear of the temple locks even on the descending arc.
                lift = np.maximum(d - dome(u, v), 0)
                depth = dome(u, y) + lift + 3.35
                depth = np.maximum(depth, d + 1.55 - 7 * t)
                return coordinates(u, y, depth)

            shapes(ob, control, channel, fold, 6)
        elif ink in ("cf8b82", "f8c7bc"):

            def crease(t):
                y = v + t * (11.4 + 0.16 * (u - center) * (-1 if far else 1))
                return coordinates(u, y, dome(u, y) + 3.45)

            shapes(ob, control, channel, crease, 4)
        elif ink in ("9d4a49", "8d433c"):

            def under(t):
                y = v + opening(u, t)[1] - lower(u)
                return coordinates(u, y, dome(u, y) + 4.5)

            shapes(ob, control, channel, under, 3)

    studio.section(group.name)
    studio.use(control.name)
    for top in (True, False):
        nx = 99
        ny = 20 if top else 8
        x, k = np.meshgrid(np.linspace(span[0] - 2, span[1] + 2, nx), np.linspace(0, 1, ny))
        u = x.ravel()
        k = k.ravel()
        a, b = opening(u, 0.0)

        def eyelid(t):
            up, down = opening(u, t)
            # Both surfaces overlap behind the eyeliner when fully shut.
            if top:
                start = np.minimum(a - 27, 456)
                y = start * (1 - k) + (up + 1.0 + 1.6 * t) * k
                r = k
            else:
                y = (down - 1.7 * t) * (1 - k) + (b + 10) * k
                r = 1 - k
            z = dome(u, y) + 3.45 + (0.3 if top else 0.1) - np.maximum(0, 0.20 - r) ** 2 * 200
            return y, z

        y, z = eyelid(0.0)
        v_mid = eyelid(0.46)[0]
        normals = face_section(u, v_mid)[1]
        colors = [
            blend(complexion(x, y, n), "#e99589", 0.09 * s**4 if top else 0.0)
            for x, y, n, s in zip(u, v_mid, normals, k)
        ]
        new = studio.model(
            "Upper lid • " + tag if top else "Lower lid • " + tag,
            list(zip(u, y, z)),
            studio.quads(ny, nx),
            colors,
        )
        shapes(new, control, channel, lambda f: coordinates(u, *eyelid(f)), 6)
