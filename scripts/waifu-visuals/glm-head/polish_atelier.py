"""The moonlit edition of the silk blouse, cuffs, collar, binding and ankle boots."""

from math import cos, sin, pi, tau, radians
import bpy
import numpy as np
import studio
from reading_costume import enamel
from reading_costume import X, Y, P, pt, norm, grid, line, egg, band, silver
from polish_paint import field, band as wash, objects, image, paint, mix, gate, smooth, basis, sculpt

ink = "#21172d"
lace = ["#4d3e5d", "#8b789e", "#c4b3d1", "#eddfed", "#fff6fc", "#fffefe"]
linen = "766186 9985aa bbaac7 dfcfe2 f8e9f3 fffafe fffeff"
noir = "080612 110d19 201a29 372b41 584763 817294 b6acc5"
lapis = "0c0c1f 131636 1d2664 2e4086 4b70d2 90bef9 eaf8ff"


def side(ob):
    return 1 if basis(ob)[:, 0].mean() > 0 else -1


def cut(x, y, x0, y0, x1, y1, w, lean=0):
    # Pointed fold, narrow at the tip and broader at its origin.
    dx = x1 - x0
    dy = y1 - y0
    t = ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy)
    d = ((x - x0) * dy - (y - y0) * dx) / (dx * dx + dy * dy) ** 0.5 - lean * t * (1 - t)
    return (
        gate(
            w * np.maximum(0, np.sin(np.pi * np.clip(t, 0, 1))) ** 0.74 * (1.24 - 0.91 * t) - abs(d),
            0.001,
            0.004,
        )
        * gate(t, 0)
        * gate(1 - t, 0)
    )


def silk():
    u, t = field()
    b = tau * u
    for ob in objects("Silk · gathered"):
        s = side(ob)
        # Azimuth measured from the inside of the wrist to keep the two sleeves mirrored.
        a = np.mod(-s * u + 0.25, 1.0)
        y = 1 - a
        root = 1 - t
        fold = 7 * b + 2 * np.sin(t * 7)
        cf = np.sin(fold) + 0.73 * np.sin(4 * b + 15 * t)
        bottom = np.cos(b)
        h = 0.681 - 0.15 * bottom - 0.111 * s * np.sin(b) + 0.05 * cf - 0.20 * gate(-cf, 0.68, 0.17)
        h -= (
            0.15 * gate(bottom, 0.62, 0.081)
            + 0.35 * smooth((t - 0.75) / 0.168)
            + 0.178 * smooth((0.41 - t) / 0.18)
        )
        h += 0.103 * gate(cf, 0.74, 0.17) + 0.19 * smooth((bottom - 0.83) / 0.16)
        h -= 0.16 * gate(-cf, 0.29, 0.29) * gate(bottom, 0.74)
        # Flared fan of backlit diagonal folds radiating from the cuff.
        for a0, y0, a1, y1, w, k in [
            (0.107, 0.353, 0.50, 0.318, 0.034, 0.18),
            (0.103, 0.37, 0.47, 0.414, 0.031, 0.16),
            (0.08, 0.414, 0.34, 0.466, 0.019, 0.11),
            (0.091, 0.506, 0.468, 0.475, 0.025, -0.078),
            (0.14, 0.606, 0.50, 0.537, 0.017, -0.06),
            (0.135, 0.604, 0.433, 0.67, 0.054, -0.014),
            (0.10, 0.725, 0.39, 0.774, 0.027, -0.094),
        ]:
            h -= 0.244 * cut(root, y, a0, y0, a1, y1, w, k)
            h -= 0.061 * cut(root, y, a0, y0, a1, y1, w * 1.75, k)
            h += 0.195 * cut(root, y, a0, y0 - 0.03, a1 + 0.019, y1 - 0.022, w * 0.74, k)
        h += 0.05 * np.sin(2 * np.pi * t)
        cloth = wash(linen, h)
        paint(ob, image("Duchesse · " + str(s), cloth), 84, width=0.199)
        # Round out the angular elbow, collect the silk more tightly at the wrist.
        p = basis(ob).reshape(-1, 84, 3)
        normals = p - p.mean(axis=1, keepdims=True)
        v = np.linspace(0, 1, len(p))[:, None]
        f = np.linspace(0, tau, 84, endpoint=False)[None, :]
        pinch = (0.060 * np.cos(9 * f - 3 * v) + 0.028 * np.sin(5 * f + 3 * v)) * smooth(
            (v - 0.58) / 0.34
        ) - 0.07
        d = normals * pinch[..., None]
        d[:, :, 1] -= 6 * np.sin(v * pi)
        d[:, :, 0] -= s * 4 * np.sin(v * pi)
        sculpt(ob, d.reshape(-1, 3))
    for ob in objects("Blouse · cap"):
        s = side(ob)
        f = b * 7 + s + 0.9 * np.sin(t * 4 + s)
        ambient = 0.73 + 0.10 * np.cos(b) - 0.10 * np.sin(b) - 0.16 * t
        z = np.sin(f) + 0.34 * np.cos(f * 2)
        h = ambient + 0.14 * z - 0.197 * gate(-z, 0.4, 0.14)
        h -= 0.27 * gate(0.3 - t + 0.10 * z, 0, 0.08) + 0.23 * gate(t, 0.59 + 0.05 * z, 0.04)
        h -= 0.14 * gate(-s * np.sin(b), 0.45)
        h += 0.19 * gate(np.cos(4 * b + 8 * t), 0.70, 0.065)
        paint(ob, image("Gathered satin · " + str(s), wash(linen, h)), 96, width=0.247)
    for ob in objects("Hand · clasp"):
        # Keep the fingers together. Darken only the turns and contact with the book.
        v = np.sin(b)
        f = gate(t, 0.51, 0.2) * gate(0.98 - t, 0.0, 0.10)
        h = 0.687 + 0.177 * np.cos(b) - 0.085 * v - 0.149 * gate(v, 0.725, 0.21)
        h -= 0.125 * gate(-np.cos(b), -0.23, 0.111) * smooth((t - 0.21) / 0.38)
        h -= 0.20 * gate(0.45 - t, 0.08, 0.12)
        h -= 0.064 * f * gate(np.cos((v * 30 + 4) * 0.47), 0.90, 0.13)
        h += 0.048 * np.cos(6 * v) * f
        c = wash("8c383e bf5d5b ec9183 ffb4a6 ffd7c6 ffeadd fff6ed", h)
        c = mix(c, "fffdfa", 0.74 * cut(t, np.mod(u + 0.5, 1.0), 0.47, 0.442, 0.60, 0.419, 0.016))
        paint(ob, image("Rose · knuckles", c), 76, width=0.34, edge="#752936")
        p = basis(ob)
        d = p * 0
        fingers = smooth((46 - abs(p[:, 0])) / 33)
        y = p[:, 1] - side(ob) * 6 - 841
        d[:, 0] = side(ob) * (
            0.61
            + 0.012 * y
            - 3.3 * smooth((abs(p[:, 0]) - 23) / 36)
            + fingers * (1.65 * (y / 24) ** 2 - 0.89 * np.cos((y + 4) * 0.47))
        )
        d[:, 1] = -0.072 * y
        d[:, 2] = 1.26 * fingers
        sculpt(ob, d)
    for ob in objects("Morocco · satin"):
        h = 0.461 + 0.062 * np.cos(4 * u + 2 * t) - 0.084 * t
        h += 0.05 * gate(0.67 - u - 0.89 * t, 0.14, 0.035)
        d = np.minimum(np.minimum(u, 1 - u), np.minimum(t, 1 - t) * 1.3)
        h -= 0.105 * gate(0.091 - d, 0.005, 0.012) + 0.072 * gate(t, 0.63, 0.19)
        h -= 0.13 * gate(0.19 - np.abs(u - 0.5), 0.02) * gate(0.466 - t, 0.0) * gate(t, 0.19)
        h += 0.064 * gate(0.008 - np.abs(d - 0.024), 0, 0.005)
        # Shallow tooling and tiny blind-stamped corners.
        x = (u - 0.5) * 162
        y = (t - 0.5) * 211
        c = wash(noir, h)
        for a in [-1, 1]:
            for j in [-1, 1]:
                r = np.abs(a * x - 65) + np.abs(j * y - 90)
                c = mix(c, "b0a1be", gate(1.0 - np.abs(r - 4), 0, 0.19))
                c = mix(c, "f9edf2", gate(1.6 - r, 0, 0.24))
                c = mix(
                    c,
                    "83748d",
                    0.57
                    * gate(0.39 - np.abs(a * x + j * y - 149), 0, 0.29)
                    * gate(j * y, 79, 0.49)
                    * gate(a * x, 53, 0.39),
                )
        paint(ob, image("Monograph · blind stamp", c), 26, closed=False)


def join(p, s=0):
    # Same counter-turn as the underlying portrait pose, evaluated in design coordinates.
    if not bpy.data.objects["GLM • Head"].get("Portrait", 0):
        return p
    x, v, d = p
    if s:
        reach = smooth((d - 62) / 110.0)
        v -= reach * (6 - 9.5 * s)
        x -= reach * 4 * s
    a = radians(-7)
    return pt(x * cos(a) + d * sin(a) + 26 * smooth((1050 - v) / 280) - 3, v, d * cos(a) - x * sin(a))


def galloon():
    studio.section("12 | Blouse & collar")
    studio.use("Spine · waist")
    for ob in list(studio.COLLECTION.objects):
        if ob.name.startswith(("Cuff ·", "Collar · lace", "Yoke · eyelet")):
            bpy.data.objects.remove(ob, do_unlink=True)

    def ruffle(label, at, pleats, height=24, edge=ink):
        m = pleats * 20
        grid(label, at, height, m, threshold=0.132, edge=edge)
        line(label + " · scallop", [at(1, i / m)[0] for i in range(m + 1)], 1.17, edge)
        for j in range(pleats):
            line(
                label + " · inflection",
                [at(t, (j + 0.54 - 0.046 * t) / pleats)[0] for t in (0.12, 0.31, 0.62, 0.84, 0.93)],
                [0.1, 0.69, 0.69, 0.54, 0.06],
                "#8b7796",
            )

    def satin(t, f, y, light=0):
        v = cos(f)
        k = 0.558 + 0.170 * v + 0.176 * t + 0.097 * sin(f) - 0.092 * y + light
        k -= (0.135 if v < -0.32 else 0) + (0.102 if v < -0.88 else 0)
        k += 0.18 if v > 0.59 and t > 0.29 else 0
        if 0.787 < t < 0.882:
            k -= 0.081
        return band(lace, k)

    def collar(t, u):
        b = tau * u
        f = b * 15 + 0.44 * t
        r = 56 + t * 17 + (4 + 1 * t) * cos(f) + 1.1 * sin(f * 2)
        v = 674 - 47 * t - 4.8 * t * t * cos(f) + 4.1 * cos(b) - 6 * cos(b) ** 4 * t
        return join(pt(r * sin(b), v, 20 + r * 0.93 * cos(b))), satin(t, f, -0.27 * cos(b), -0.096)

    ruffle("Ruff · snow pearl", collar, 15)
    for s in (-1, 1):
        # Lace flowing from the shoulder seam, linked across the back of the yoke.
        def wing(t, u):
            b = tau * u
            f = b * 12 + 1.1 * t - 0.31 * sin(b)
            r = 36 + t * 27 + (4 + 2 * t) * cos(f)
            x = s * (94 + r * sin(b))
            y = 666 + 26 * t + 10 * cos(b) - 11 * t * sin(b) - 5 * t * cos(f)
            z = 12 + r * cos(b) * 1.186
            return join(pt(x, y, z)), satin(t, f, 0.21, -0.058)

        ruffle("Yoke · lily", wing, 12)
        axis = norm(pt(-s, 0.01, 0.6))
        az = norm(np.cross(axis, Y))
        center = pt(s * 89, 837, 186)

        def at(q, r, b):
            return join(center + axis * q + (Y * cos(b) + az * sin(b)) * r, s)

        def cuff(t, u):
            b = tau * u
            f = b * 9 + 0.37 * t + s * 0.44
            r = 31 + 12 * t + (2 + 1 * t) * cos(f) + 1.71 * sin(f * 2)
            return at(4 + 30 * t + 3.6 * t * cos(f), r, b), satin(t, f, cos(b))

        def outer(t, u):
            b = tau * u
            f = b * 10 + 0.37 * t
            r = 39 + 11 * t + (3 + 1.5 * t) * cos(f)
            return at(2 - 16 * t - 3.1 * t * cos(f), r, b), satin(t, f, cos(b), -0.08)

        def velvet(t, u):
            b = tau * u
            f = b * 10 + 0.37 * t
            r = 46 + 3 * cos(f) + 1.7 * cos(t * pi)
            c = band(
                ["#090610", "#110d1a", "#231a2e", "#453853", "#6a5875", "#96849f"],
                0.38 + 0.18 * cos(f) - 0.11 * cos(b) + 0.09 * sin(t * 6),
            )
            return at(-11 + 14 * t + 2 * cos(f), r, b), c

        ruffle("Wrist · outer", outer, 10)
        ruffle("Wrist · whitework", cuff, 9, edge="#38243e")
        grid("Wrist · onyx", velvet, 18, 180, threshold=0.21)
        for t in (0, 1):
            line("Wrist · binding", [velvet(t, k / 180)[0] for k in range(181)], 1.75, "#150d1e")
        # Small, folded velvet rosette set at the centre of the visible side.
        cen = center - 4 * axis - s * az * 53
        for j in (-1, 1):

            def knot(t, u):
                b = tau * u
                x = cos(b) * (4 + 5 * t)
                y = j * (3 + 16 * t - 1.4 * x * x / 64)
                z = (4 + 1.3 * t) * sin(b) + 2.6 * sin(t * pi)
                c = band(
                    ["#100b17", "#251c30", "#382947", "#463654", "#736080", "#b5a0bd"],
                    0.29 + 0.186 * sin(b) + 0.11 * cos(b * 3 - 2 * t) + 0.125 * cos(t * 9),
                )
                return join(cen + pt(x, y, z), s), c

            grid("Wrist · loop", knot, 22, 56, caps=True)
            line("Wrist · velvet trim", [knot(1, k / 56)[0] for k in range(57)], 1.32, "#170f22")
        egg("Wrist · button", join(cen + P * 4, s), [6.8, 6.8, 5], silver)
        egg(
            "Wrist · enamel",
            join(cen + P * 7, s),
            [5, 5, 4],
            ["#0b0710", "#180d22", "#261e2e", "#3d3450", "#675570", "#887698"],
        )
        egg("Wrist · pin", join(cen + P * 11 + pt(-1, -2, 0), s), [1.5, 1.5, 1], "#fffaff")


def ribbon():
    studio.section("12 | Blouse & collar")
    studio.use("Spine · waist")
    for ob in list(studio.COLLECTION.objects):
        if ob.name.startswith(("Moire ·", "Locket")) or (
            ob.name.startswith("Filigree") and abs(ob.data.splines[0].points[0].co[0]) < 0.4
        ):
            bpy.data.objects.remove(ob, do_unlink=True)
    c = pt(0, 673, 140)
    loc = join(c)

    def axis(d):
        return norm(join(c + d) - loc)

    enamel("Locket", loc, 23.94, axis(X - 0.695 * Y), axis(0.695 * X + Y), axis(P))
    a, t = field(640, 320)
    b = a * tau
    z = np.cos(b)
    r = np.sin(b)
    # Curved warp and two folded selvedges on each loop.
    d = r + 0.19 - 0.26 * np.sin(pi * t) + 0.053 * t
    f = np.cos(4 * b + 0.5 + 1.29 * t)
    h = 0.29 + 0.111 * z - 0.054 * r + 0.068 * f + 0.068 * np.sin(12 * t - 1.79 * r)
    h += 0.088 * gate(f, 0.37, 0.11) + 0.082 * gate(np.sin(12 * t - 2.47 * r), 0.71, 0.13)
    h -= 0.13 * gate(0.38 - t, 0.04, 0.045) + 0.121 * gate(t, 0.872, 0.065)
    h += 0.084 * gate(t, 0.975, 0.032)
    c = mix(wash(noir, h), wash(lapis, h + 0.173), gate(0.119 - abs(d), 0))
    c = mix(c, "a5c4ff", 0.59 * gate(0.019 - abs(d + 0.091), 0) * gate(np.cos(11 * t - 1.7), 0.06))
    im = image("Regimental silk", c)
    for s in (-1, 1):

        def loop(t, u):
            b = tau * u
            w = sin(b)
            x = (10 + 77 * t - 12 * t * cos(b) ** 2 + 3 * t * sin(2 * b)) * s
            y = 676 - 16 * t - 6 * sin(pi * t) + (14 + 16 * t + 5 * t * t) * w + 2 * t * w * w
            d = 104 + cos(b) * (6 + 7 * t + 10 * sin(t * pi)) + 3 * sin(t * 5) + 3 * sin(b * 4 + 1.2 * t)
            return join(pt(x, y, d)), ink

        ob = grid("Grosgrain · loop", loop, 48, 116, caps=True, threshold=0.272)
        paint(ob, im, 116)
        line("Grosgrain · fold", [loop(1, j / 116)[0] for j in range(117)], 2.02, "#100a17")
        for k in [-1, 1]:
            line(
                "Grosgrain · pleat",
                [loop(t, k * 0.076 + 0.03 * sin(pi * t))[0] + P for t in np.linspace(0.12, 0.82, 9)],
                [0.36, 1.45, 1.39, 1.25, 1.08, 0.93, 0.81, 0.58, 0.04],
                "#191126",
            )

        def second(t, u):
            p, _ = loop(t, u + 0.12)
            p = p + pt(7 * s * t, 17 * t, -14)
            a = (0.12 + u) * tau
            h = 0.28 + 0.18 * cos(a) - 0.084 * sin(a) + 0.107 * cos(t * 11 + 0.5 * a)
            return p, band(["#090613", "#0e0a18", "#22182c", "#44354c", "#665171", "#937b9e"], h)

        grid("Grosgrain · return", second, 26, 80, caps=True, threshold=0.31)
        line("Grosgrain · rolled hem", [second(1, j / 80)[0] for j in range(81)], 1.9, "#0d0713")


def boots():
    studio.section("14 | Hips, stockings & boots")
    studio.use("Pelvis · sacrum")
    for ob in list(studio.COLLECTION.objects):
        if ob.name.startswith(
            (
                "Boot · catchlight",
                "Boot · knotted ribbon",
                "Boot · satin thread",
                "Boot · crisscross",
                "Boot · eyelet",
                "Boot · knot",
            )
        ):
            bpy.data.objects.remove(ob, do_unlink=True)
    u, t = field(1024, 512)
    a = tau * u
    x = np.sin(a)
    z = np.cos(a)
    b = np.minimum(u, 1 - u)
    f = np.cos(14 * t - 3 * a) + 0.45 * np.cos(24 * t + 2 * a)
    h = 0.654 - 0.10 * x + 0.211 * z - 0.15 * gate(t, 0.781, 0.066)
    h += 0.046 * f + 0.09 * gate(f, 0.76, 0.12) - 0.161 * gate(-f, 0.67, 0.056)
    h -= 0.21 * gate(0.277 - t, 0.02, 0.09)
    h -= 0.16 * gate(x, 0.87, 0.055) * gate(t, 0.572, 0.061)
    # Folded tongue, double saddle-stitch and scallop across the vamp.
    w = 0.074 + 0.019 * np.sin(pi * t) - 0.008 * np.cos(12 * t)
    h -= 0.097 * gate(w - b, 0.001, 0.004)
    h -= 0.143 * gate(0.002 - abs(w - b), 0, 0.0036)
    h += 0.092 * gate(0.006 - abs(w - b + 0.011), 0, 0.005)
    h -= 0.28 * gate(0.004 - abs(w - b + 0.011), 0, 0.002) * gate(np.sin(201 * t), 0.11, 0.08)
    seam = 0.695 + 0.081 * np.cos(a * 4) - 0.099 * np.sin(a)
    h -= 0.106 * gate(0.005 - abs(seam - t), 0, 0.006)
    h -= 0.123 * gate(0.0028 - abs(seam + 0.018 - t), 0, 0.008) * gate(np.sin(86 * a), 0, 0.16)
    for x0, y0, x1, y1, k in [
        (0.069, 0.412, 0.161, 0.294, 0.011),
        (0.185, 0.306, 0.262, 0.379, 0.027),
        (0.147, 0.478, 0.249, 0.424, 0.023),
        (0.192, 0.522, 0.266, 0.483, 0.017),
        (0.088, 0.427, 0.166, 0.58, 0.012),
        (0.075, 0.65, 0.226, 0.59, 0.021),
        (0.145, 0.686, 0.238, 0.647, 0.024),
    ]:
        h -= 0.125 * cut(b, t, x0, y0, x1, y1, k, 0.041)
        h += 0.133 * cut(b, t, x0, y0 + 0.031, x1, y1 + 0.023, k * 0.92, 0.041)
    h += 0.064 * gate(0.025 - abs(b - 0.183), 0, 0.022)
    c = wash(linen, h)
    vamp = image("Pearl · ankle panels", c)
    h = 0.119 + 0.095 * z + 0.083 * np.cos(3 * a) + 0.061 * np.sin(2 * t) + 0.084 * np.sin(5 * a)
    h += 0.15 * gate(0.017 - abs(b - 0.238), 0, 0.012) * gate(t, 0.21)
    h += 0.129 * gate(z, 0.23, 0.14) * gate(t, 0.694, 0.034)
    h += 0.157 * gate(0.021 - abs(t - 0.89), 0, 0.029)
    h -= 0.17 * gate(t, 0.94)
    c = wash(noir, h)
    for x0, t0, w, dh, strength in [
        (-0.62, 0.401, 0.351, 0.137, 0.192),
        (-0.665, 0.337, 0.144, 0.055, 0.54),
        (-0.876, 0.58, 0.037, 0.05, 0.82),
        (0.227, 0.474, 0.249, 0.074, 0.36),
        (0.231, 0.477, 0.126, 0.034, 0.987),
        (0.453, 0.402, 0.047, 0.024, 0.84),
        (-0.12, 0.84, 0.33, 0.026, 0.21),
    ]:
        r = ((x - x0) / w) ** 2 + ((t - t0 - 0.312 * (x - x0) ** 2 + 0.18 * (x - x0)) / dh) ** 2
        c = mix(c, "fffafe", strength * gate(1 - r, 0, 0.47) * gate(z, 0.08, 0.1))
    toe = image("Obsidian · cap toes", c)
    for ob in objects("Boot · patent toe"):
        paint(ob, toe, 68, width=0.234)
    for ob in objects("Boot · "):
        if ob.name.startswith(("Boot · block heel", "Boot · patent sole")):
            h = 0.108 + 0.08 * np.cos(a * 5) + 0.08 * np.sin(4 * a) + 0.05 * np.sin(t * 4)
            h += 0.29 * gate(0.014 - abs(b - 0.236), 0, 0.014)
            h += 0.22 * gate(0.006 - abs(b - 0.30), 0, 0.009) * gate(0.92 - t, 0)
            h += 0.159 * gate(0.012 - abs(t - 0.738), 0, 0.018)
            paint(ob, image("Patent · edge", wash(noir, h)), 68, width=0.18)
    dg = bpy.context.evaluated_depsgraph_get()
    for ob in objects("Boot · instep"):
        paint(ob, vamp, 68, width=0.235)
        # Use the actual posed sections of the ankle for both the upright and crossed feet.
        v = ob.evaluated_get(dg)
        q = np.array([v.matrix_world @ j.co for j in v.data.vertices])[:, [0, 2, 1]] * [100, -100, -100] + [
            0,
            400,
            0,
        ]
        rings = q.reshape(36, 68, 3)
        right = norm(rings[14, 17] - rings[14, 51])
        fore = norm(rings[14, 0] - rings[14, 34])

        def at(x, y, d):
            depth = np.interp(y, rings[:, 0, 1], rings[:, 0] @ fore)
            front = rings[0, 0] @ right
            return front * right + Y * y + (depth + d) * fore + x * right

        for j in range(5):
            y = 1319 + j * 13
            for sign in (-1, 1):
                p = at(sign * 17, y, 1.5)
                egg(
                    "Leather · eyelet",
                    p,
                    [4.31, 4.12, 3.1],
                    ["#08040f", "#0c0813", "#191420", "#231b2e", "#56495c", "#aa9aaf"],
                    right,
                    Y,
                    fore,
                )
                egg("Leather · glint", p + fore * 2.91 - Y * 1.8 - right * 1.8, [1.1, 0.86, 0.72], "#e1d9ee")
                if j == 4:
                    continue
                path = [
                    at(sign * 17 * (1 - 2 * t), y + 13 * t, (5.48 + 1.63 * sign) * sin(t * pi) + 2)
                    for t in np.linspace(0, 1, 13)
                ]
                line("Shoe · cord", path, 2.56, "#1a1122")
                line("Shoe · satin cord", [p + fore * 2.28 - Y * 0.51 for p in path], 0.58, "#4e3e57")
        for s in (-1, 1):

            def bow(t, u):
                b = tau * u
                x = 7 + 26 * t - 4 * t * cos(b) ** 2
                y = 1310 - 5 * t + (4 + 6 * t) * sin(b)
                d = 12 + (3 + 3 * t + sin(t * pi)) * cos(b) - 2 * t
                return at(x * s, y, d), band(
                    ["#0a0712", "#140e1e", "#2c2337", "#46384e", "#5c4f71", "#b0a0b0"],
                    0.36 + 0.11 * cos(b) + 0.133 * cos(b * 3) + 0.11 * sin(9 * t),
                )

            grid("Shoe · velvet bow", bow, 22, 48, caps=True)
            line("Shoe · hem", [bow(1, j / 48)[0] for j in range(49)], 1.23, "#11091b")
            line(
                "Shoe · ribbon",
                [at(s * x, y, d) for x, y, d in [(0, 1310, 13), (6, 1318, 12), (12, 1331, 11), (19, 1341, 8)]],
                3.8,
                "#160e22",
            )
            line(
                "Shoe · piping",
                [
                    at(s * x, y, d)
                    for x, y, d in [(0, 1310, 16), (6, 1318, 15.5), (12, 1331, 14.6), (19, 1341, 11.6)]
                ],
                0.91,
                "#695776",
            )
        egg(
            "Shoe · bow knot",
            at(0, 1310, 13),
            [8.4, 9, 8],
            ["#100816", "#190e20", "#2a1f32", "#42354f", "#645675", "#ab9bad"],
            right,
            Y,
            fore,
        )


def build():
    silk()
    galloon()
    ribbon()
    boots()
