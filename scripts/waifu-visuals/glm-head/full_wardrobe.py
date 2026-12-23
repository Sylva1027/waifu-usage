"""Full-length version of the midnight dress, in the reading rig's design units."""

from math import cos, sin, pi, tau, exp

import bpy
import numpy as np
import reading_costume as c
import studio
from reading_costume import (
    X,
    Y,
    P,
    pt,
    band,
    norm,
    grid,
    surface,
    line,
    egg,
    garment,
    frill,
    plate,
    bow,
    enamel,
    silk,
    ivory,
    blue,
    ink,
    peach,
    silver,
    white,
)
from studio import clamp, cat, interpolate

taffeta = ["#0c0a15", "#17121f", "#241d2c", "#342a3d", "#47394e", "#63526c"]
flounce = ["#181323", "#2f283f", "#443e59", "#595274", "#776b89", "#a799ba"]
lace = ["#473550", "#83738e", "#b9aac7", "#dfd4ea", "#fcf3ff", "#fffbff"]
boot = ["#080610", "#100c16", "#17131e", "#2c2434", "#514660", "#82728b"]


def jewel(cen, r):
    # A slim, chamfered mount with a crisp diamond perimeter.
    def ring(scale, depth):
        return [
            cen + pt(x * r * scale, y * r * scale, depth) for x, y in [(0, -1), (0.84, 0), (0, 1), (-0.84, 0)]
        ]

    pts = ring(1.34, -3) + ring(1.26, -1) + ring(1, 0) + ring(0.76, 1.3) + [cen + pt(-0.17 * r, -0.08 * r, 4)]
    faces = []
    for i in range(3):
        faces.extend(
            [(4 * i + j, 4 * i + (j + 1) % 4, 4 * i + (j + 1) % 4 + 4, 4 * i + j + 4) for j in range(4)]
        )
    surface(
        "Cut silver · bezel",
        pts[:-1],
        faces,
        [ink] * 4
        + ["#776a88", ink, "#47364b", ink]
        + ["#eee7fa", white, "#bfb4d6", "#efe5fb"]
        + ["#f8f4ff"] * 4,
        threshold=0,
        smooth=False,
    )
    for j, col in enumerate(["#253375", "#a0ccff", "#4266de", "#161845"]):
        surface("Cut sapphire", [pts[12 + j], pts[12 + (j + 1) % 4], pts[-1]], [(0, 1, 2)], col, threshold=0)
    line("Spark", [cen + pt(-0.35 * r, -0.02 * r, 4), cen + pt(0.05 * r, -0.21 * r, 4)], [0.44, 1.07], white)


def section(name, pivot):
    studio.section(name)
    studio.use(pivot.name)


def spline(name, knots, palette, base=0.63, folds=0, edge=ink, width=0.18):
    # Cross sections perpendicular to the centreline. The section axes are
    # parallel transported, so a bent sleeve never flips at its elbow.
    count = 56
    frames = []
    last = Y
    for i in range(count + 1):
        t = i / count
        axis = norm(np.array(cat(knots, t + 0.001)[:3]) - cat(knots, t - 0.001)[:3])
        ex = norm(last - axis * last.dot(axis))
        ez = np.cross(axis, ex)
        frames.append((ex, ez))
        last = ex

    def shape(t, a):
        x, y, p, r, h = cat(knots, t)
        ex, ez = frames[round(t * count)]
        b = tau * a
        u = ex * cos(b) + ez * sin(b)
        f = sin(7 * b + 2 * sin(t * 7)) + 0.73 * sin(4 * b + 15 * t)
        v = pt(x, y, p) + ex * cos(b) * r + ez * sin(b) * h + folds * u * f
        lighting = base + u.dot(pt(-0.13, -0.29, 0.20)) - 0.09 * cos(t * tau)
        if folds:
            lighting += 0.08 * f - 0.23 * clamp((-f - 0.51) * 4) + 0.07 * clamp((f - 1.3) * 6)
        return v, band(palette, lighting)

    grid(name, shape, count, 84, caps=True, threshold=width, edge=edge)


def torso(chest):
    section("12 | Blouse & collar", chest)
    # Keep the reading study collar, replace the cropped peplum, waist
    # ornaments and forearms with the longer, closed-book silhouette.
    before = set(studio.COLLECTION.objects)
    c.bodice()
    take = True
    for ob in list(studio.COLLECTION.objects):
        if ob in before:
            continue
        if ob.name.startswith("Peplum"):
            take = False
        if not take or ob.name.startswith(("Princess seam", "Pearl snap")):
            bpy.data.objects.remove(ob, do_unlink=True)
    for s in [-1, 1]:
        before = set(studio.COLLECTION.objects)
        c.sleeve(s)
        for ob in list(studio.COLLECTION.objects):
            if ob not in before and ob.name.startswith(("Blouse · balloon", "Cuff ·")):
                bpy.data.objects.remove(ob, do_unlink=True)
        spline(
            "Silk · gathered forearm",
            [
                (s * 148, 769, 34, 40, 41),
                (s * 161, 801, 54, 53, 55),
                (s * 162, 828, 89, 64, 62),
                (s * 142, 837, 131, 62, 60),
                (s * 113, 838, 161, 53, 51),
                (s * 89, 838, 182, 38, 40),
            ],
            ivory,
            0.69,
            3.1,
        )
        axis = norm(pt(-s, 0.01, 0.60))
        az = norm(np.cross(axis, Y))
        center = pt(s * 97, 837, 177)
        frill("Cuff · lace", center - 11 * axis, Y, az, axis, 43, 22, ivory, 10, 5)
        frill("Cuff · velvet", center - 5 * axis, Y, az, axis, 46, 12, silk, 10, 4)
        frill("Cuff · ruffle", center + 10 * axis, Y, az, axis, 32, 17, ivory, 9, 5)
        egg("Cuff · moonstone", center + pt(s * 24, -6, 44), [6, 7, 5], silver)
        for dy in (-8, 8):
            egg("Cuff · tiny bow", center + pt(s * 25, dy, 42), [6, 10, 5], silk)

        # Fingers closing over the front board, with both wrists supported.
        def grip(t, a):
            # The knuckles share one continuous silhouette. The fist tapers
            # into the cuff and curls over the book instead of a row of beads.
            x, depth, hw, hp = cat(
                [
                    (84, 178, 19, 17),
                    (61, 194, 27, 23),
                    (37, 198, 32, 25),
                    (15, 194, 30, 23),
                    (6, 191, 23, 16),
                    (2, 186, 1, 1),
                ],
                t,
            )
            b = tau * a
            u, v = sin(b), cos(b)
            y = 841 + s * 6 + hw * u
            groove = cos((y - 837 - s * 6) * 0.47)
            f = clamp((t - 0.31) * 3) * clamp((0.97 - t) * 10) * clamp((u + 1) * 3)
            pos = pt(s * (x + groove * 1.42 * f + u * 3), y, depth + hp * v - 0.94 * groove * f)
            return pos, band(peach, 0.577 + 0.205 * v - 0.153 * u - 0.055 * f * groove)

        grid("Hand · clasp", grip, 44, 76, caps=True, threshold=0.311, edge="#8c393f")
        for j in range(3):
            y = 829 + j * 12 + s * 6
            line(
                "Hand · crease",
                [
                    pt(s * xx, y + d, z)
                    for xx, d, z in [(6, 1, 203), (10, 0, 208), (15, -1, 215), (21, -2, 218)]
                ],
                [0.5, 0.88, 0.84, 0.06],
                "#cc786d",
            )
        egg(
            "Hand · thumb",
            pt(s * 26, 817 + s * 6, 196),
            [20, 12, 16],
            peach,
            norm(X - s * 0.21 * Y),
            norm(Y + s * 0.21 * X),
            P,
            "#9a423f",
            0.12,
        )
        frill("Cuff · white binding", center + 13 * axis, Y, az, axis, 36, 21, ivory, 8, 6)


def book(pivot):
    section("13 | Closed monograph", pivot)
    # The little book leans into the chest, corner toward the viewer.
    origin = pt(0, 814, 133)
    xx = norm(X + 0.184 * Y)
    yy = norm(-0.184 * X + Y + 0.225 * P)
    zz = norm(np.cross(xx, yy))

    def at(x, y, z):
        return origin + xx * x + yy * y + zz * z

    plate("Morocco · back", lambda x, y, z: at(x, y, z - 17), 170, 218, 7, ink, 6)
    plate("Parchment · deckle", lambda x, y, z: at(x, y, z + 16), 159, 205, 33, "#eee1e3", 3)
    for i in range(6):
        z = 12 - 5 * i
        line(
            "Paper · leaves",
            [at(-79, -103, z), at(79, -103, z), at(80, -80, z), at(80, 102, z)],
            0.59,
            "#baadbb",
        )
    plate("Morocco · face", lambda x, y, z: at(x, y, z + 23), 170, 218, 7, "#100d16", 6)
    egg("Morocco · spine", origin - xx * 82, (9, 109, 25), boot, xx, yy, zz)

    def face(t, a):
        return at(162 * (a - 0.5), 211 * (t - 0.5), 23.6), band(
            taffeta, 0.33 + 0.28 * (1 - t) + 0.085 * cos(5 * a + 4 * t)
        )

    grid("Morocco · satin", face, 27, 26, False, threshold=0)
    for k in (6, 13):
        for s in (-1, 1):
            line("Silver · edge", [at(s * (85 - k), j * (109 - k), 25) for j in (-1, 1)], 0.84, "#efe6f7")
            line("Silver · edge", [at(j * (85 - k), s * (109 - k), 25) for j in (-1, 1)], 0.84, "#efe6f7")
    for s in (-1, 1):
        for j in (-1, 1):
            line(
                "Silver · corner",
                [
                    at(s * (85 - x), j * (109 - y), 25)
                    for x, y in [(6, 28), (17, 19), (29, 6), (19, 23), (6, 28)]
                ],
                1,
                "#eee5f3",
            )
    enamel("Monograph · Z", at(0, -37, 26), 21, xx, yy, zz)


def skirt(t, a, layer=0):
    # A widening bell supported at the high waist. The same surface
    # parameterization locates the facing, stitched border and apron motif.
    w, d = interpolate([(0, 112, 76), (0.20, 159, 106), (0.47, 232, 158), (0.78, 292, 217), (1, 310, 238)], t)
    f = 16 * a + 0.52 * sin(4 * a) + 0.5 * sin(3.72 * t + 2 * a)
    pleat = (sin(f) + 0.20 * sin(2 * f)) * (3 + 5 * t)
    pleat *= 0.25 + 0.75 * clamp((abs(a) - 0.285) * 10)
    v = 906 + 352 * t + t * t * (4 * sin(8 * a) + 2 * cos(20 * a) - 9 * (1 - cos(a)))
    return pt((w + layer + pleat) * sin(a), v, 4 + (d + layer + pleat) * cos(a))


def dress(pivot):
    section("15 | Skirt · lined bell", pivot)

    def skirt_color(t, a, light):
        f = 16 * a + 0.52 * sin(4 * a) + 0.5 * sin(3.72 * t + 2 * a)
        shade = 0.32 + 0.07 * sin(f) + 0.08 * cos(f) + 0.08 * cos(7 * a + t) - 0.08 * sin(2 * a)
        shade += 0.14 * cos(a) - 0.16 * clamp((-cos(f) - 0.54) * 5) - 0.16 * (1 - t) ** 2
        if light:
            return band(
                ivory,
                0.55
                + 0.29 * cos(6 * a)
                + 0.04 * cos(22 * a + 4 * t)
                - 0.27 * (1 - t) ** 2
                - 0.22 * clamp((abs(a) - 0.19) * 8),
            )
        return band(taffeta, shade)

    def outer(t, u):
        a = tau * (u - 0.5)
        return skirt(t, a), skirt_color(t, a, False)

    grid("Taffeta · sixteen gores", outer, 60, 320, threshold=0.12)

    def apron(t, u):
        a = 0.335 * (u * 2 - 1)
        return skirt(t, a, 3) + Y * 4 * t, skirt_color(t, a, True)

    grid("Ivory · front inset", apron, 40, 90, False, threshold=0.035)

    def seam(a, t, off=5):
        return skirt(t, a, off) + Y * 4 * t

    def applique(name, points, clr):
        surface(name, points, [tuple(range(len(points)))], clr, threshold=0, smooth=False)

    def hem(t, u):
        a = tau * (u - 0.5)
        k = 44 * a + 0.38 * sin(9 * a) + 0.25 * t
        p = skirt(1, a, -10 + 8 * sin(k) + 10 * t) + Y * (-28 + 66 * t - 4 * cos(k))
        h = (
            0.44
            + 0.14 * cos(a)
            - 0.16 * sin(a)
            + 0.15 * cos(k)
            + 0.09 * sin(k)
            + 0.16 * t
            - 0.31 * clamp((-0.54 - cos(k)) * 6)
        )
        return p, band(flounce, h)

    grid("Double georgette · fluted hem", hem, 14, 616, threshold=0.09)
    line("Hem · ink", [hem(1, i / 660)[0] for i in range(661)], 2)
    for t, r, clr in [(0.957, 1.8, "#bcb0c5"), (0.975, 1, "#f3ecf8"), (1, 2, ink)]:
        line("Skirt · piping", [skirt(t, a, 1.8) for a in np.linspace(0.34, tau - 0.34, 430)], r, clr)
    for t, r in [(0.956, 2.3), (0.979, 1.8)]:
        w = 0.335 - (1 - t)
        path = [seam(-w, k) for k in np.linspace(0.1, t, 54)]
        path += [seam(a, t) for a in np.linspace(-w, w, 70)]
        path += [seam(w, k) for k in np.linspace(t, 0.1, 54)]
        line("Apron · embroidered frame", path, r, "#433548")
    for s in (-1, 1):
        line("Apron · edging", [seam(s * 0.335, t) for t in np.linspace(0.1, 1, 80)], 1.35)
        line(
            "Apron · chevron",
            [
                seam(s * x, t, 10)
                for x, t in [(0, 0.992), (0.066, 0.942), (0.166, 0.866), (0.065, 0.968), (0, 0.992)]
            ],
            1.55,
            "#493d53",
        )
        for a, t in [(0.25, 0.927), (0.255, 0.886), (0.22, 0.922)]:
            applique(
                "Petit point",
                [seam(s * (a + b * 0.013), t + d * 0.014, 7) for b, d in [(0, -1), (1, 0), (0, 1), (-1, 0)]],
                "#3c3046",
            )

    def stamp(a, t, w, h, clr, diamond=False, off=5.8):
        coords = [(0, -1), (1, 0), (0, 1), (-1, 0)] if diamond else [(-1, -1), (1, -1), (1, 1), (-1, 1)]
        applique(
            "Petit point",
            [
                (skirt(t + y * h, a + x * w, 1.5) if a > 0.34 else seam(a + x * w, t + y * h, off))
                for x, y in coords
            ],
            clr,
        )

    for x, y in (
        [(i, 0) for i in range(-3, 4)]
        + [(0, i) for i in (-3, -2, -1, 1, 2, 3)]
        + [(s * x, j * x) for s in (-1, 1) for j in (-1, 1) for x in (1, 2)]
    ):
        stamp(0.034 * x, 0.733 + 0.028 * y, 0.0145, 0.012, "#251d30")
    for t, r in [(0.607, 0.012), (0.545, 0.019), (0.482, 0.025)]:
        stamp(0, t, r, r * 1.2, "#483851", True)
    stamp(0, 0.481, 0.009, 0.010, white, True, 10)
    jewel(seam(0, 0.895, 12), 13)
    for i in range(21):
        a = 0.445 + i * (tau - 0.89) / 20
        stamp(a, 0.929, 0.012 if i % 2 else 0.02, 0.011 if i % 2 else 0.022, "#efe6f3", True, 3)
    overskirt()
    sash()


def overskirt():
    def end(a):
        return 0.065 + 0.76 * (1 - exp(-(((abs(a) - 0.22) / 0.85) ** 1.5))) + 0.032 * sin(4 * abs(a))

    def side(a, t):
        q = t * end(a)
        f = 12 * a + q * 1.2
        return skirt(q, a, 11 + 24 * q + 6 * sin(f) + 6 * sin(2 * a)) + Y * 4 * cos(7 * a) * q

    def overlay(t, u):
        a = 0.22 + (tau - 0.44) * u
        if a > pi:
            a -= tau
        f = 12 * a + t * 1.2
        val = (
            0.32
            + 0.11 * cos(a)
            - 0.08 * sin(a)
            + 0.1 * sin(f)
            + 0.095 * cos(f)
            + 0.11 * cos(4 * a + t)
            - 0.14 * clamp((-cos(f) - 0.63) * 6)
        )
        return side(a, t), band(taffeta, val)

    grid("Overskirt · swallowtail", overlay, 35, 241, False, threshold=0.15)

    def lining(t, u):
        a = 0.22 + (tau - 0.44) * u
        if a > pi:
            a -= tau
        q = end(a) + (0.198 * t - 0.073) * (0.15 + 0.85 * clamp((abs(a) - 0.22) * 3))
        f = 37 * a + 2.8 * t + 0.45 * sin(3 * a)
        p = skirt(q, a, 9 + 11 * q + 8.4 * sin(f) + 5 * t)
        return p + Y * (11 * t + 6 * cos(f)), band(
            lace, 0.51 + 0.14 * cos(a) + 0.21 * cos(f) + 0.126 * t - 0.21 * clamp((-cos(f) - 0.32) * 5)
        )

    grid("Overskirt · white ruffle", lining, 17, 610, False, threshold=0.075)
    line("Ruffle · ink", [lining(1, i / 610)[0] for i in range(611)], 1.55)
    for ht, r, color in [(1, 2.65, ink), (0.94, 1.4, "#efe4f4"), (0.911, 0.64, "#b7adbc")]:
        line(
            "Overskirt · edge",
            [
                overlay(ht, u)[0] + pt(2 * sin(a), 0, 2 * cos(a))
                for u, a in zip(np.linspace(0, 1, 420), np.linspace(0.22, tau - 0.22, 420))
            ],
            r,
            color,
        )
    for s in (-1, 1):
        for a in [1.07, 1.74, 2.44, pi]:
            if s < 0 and a == pi:
                continue
            line(
                "Overskirt · lozenge",
                [
                    side(s * (a + x), 0.824 + y) + pt(3 * s * sin(a), 0, 3 * cos(a))
                    for x, y in [(0, -0.064), (0.027, 0), (0, 0.064), (-0.027, 0), (0, -0.064)]
                ],
                1.7,
                "#fff4fa",
            )
    # The two pointed fronts sit over the open apron.
    for s in (-1, 1):

        def panel(t, u):
            a = s * (0.13 + 0.635 * u - 0.05 * t)
            return skirt(t * (0.368 - 0.119 * u), a, 26 + 6 * t + 10 * sin(5 * u)), band(
                taffeta, 0.54 - 0.14 * t - 0.12 * cos(u * 8) + 0.06 * s
            )

        grid("Peplum · pointed lapel", panel, 21, 40, False, threshold=0.09)
        for r, off, clr in [(2, 0, ink), (1.2, 0.06, "#ded4e4")]:
            pts = [panel(t, off * 0.55)[0] + 2 * P for t in np.linspace(0.01, 1 - off, 31)]
            pts += [panel(1 - off, u)[0] + 2 * P for u in np.linspace(off * 0.55, 1, 41)]
            line("Lapel · bound edge", pts, r, clr)
        line(
            "Lapel · embroidered star",
            [
                panel(t, u)[0] + 3 * P
                for t, u in [(0.71, 0.22), (0.79, 0.27), (0.854, 0.22), (0.79, 0.167), (0.71, 0.22)]
            ],
            1.7,
            white,
        )


def sash():
    garment(
        "Waist · velvet",
        [(0, 884, 8, 113, 80), (0, 899, 8, 119, 86), (0, 925, 7, 132, 92), (0, 935, 5, 138, 96)],
        silk,
    )
    for i in range(23):
        f = i / 22
        a = -0.76 + 1.27 * f
        pos = skirt(0.039 + 0.089 * sin(pi * f), a, 46)
        line(
            "Waist · chain",
            [pos + pt(5.1 * cos(b), 3.6 * sin(b), 2.7 * sin(b + i)) for b in np.linspace(0, tau, 21)],
            1.27,
            "#e6d9ed",
        )
    bow(pt(137, 939, 123), 1.24)
    jewel(pt(72, 928, 150), 19)
    jewel(pt(73, 971, 160), 11)
    for j in range(2):
        path = (
            [pt(73, 944, 148), pt(73, 975, 156), pt(76, 1006, 170), pt(76, 1035, 180)]
            if not j
            else [pt(137, 947, 143), pt(147, 1020, 154), pt(154, 1092, 183), pt(165, 1178, 210)]
        )
        for k, r in enumerate([5, 2.7]):
            line("Chatelaine · ribbon", [p + k * 4 * P for p in path], r, ink if k == 0 else blue[4])
        for t in [0.9] if not j else [0.41, 0.64, 0.79]:
            jewel(np.array(cat(path, t)) + P * 10, 9 if t != 0.64 else 13)
        end = path[-1] + 8 * P
        garment(
            "Chatelaine · ivory pendant",
            [
                (end[0], end[1] - 9, end[2], 1, 1),
                (end[0], end[1] + 3, end[2], 6, 5),
                (end[0] - 2, end[1] + 19, end[2], 10, 6),
            ],
            ivory,
            4,
            1,
            threshold=0.22,
        )


def lower(pivot):
    section("14 | Hips, stockings & boots", pivot)
    garment(
        "Waist · foundation",
        [
            (0, 831, 7, 91, 65),
            (0, 922, 4, 99, 67),
            (0, 986, -1, 119, 80),
            (0, 1030, -2, 109, 70),
            (0, 1063, -1, 84, 51),
        ],
        silk,
    )
    egg("Pelvis · seat", pt(0, 1006, -4), (116, 76, 79), silk)
    for s in (-1, 1):
        x = s * 47
        p = s * 66
        garment(
            "Stocking · " + ("L" if s < 0 else "R"),
            [
                (s * 53, 1007, 4, 49, 48),
                (s * 58, 1045, p * 0.25, 56, 54),
                (s * 59, 1107, p * 0.57 + 12, 50, 50),
                (s * 54, 1170, p * 0.75 + 17, 43, 42),
                (s * 51, 1190, p * 0.78 + 13, 42, 42),
                (s * 50, 1236, p * 0.9, 44, 43),
                (x, 1284, p, 36, 36),
                (x, 1351, p, 33, 30),
            ],
            flounce,
            threshold=0.19,
        )
        shoe(x, p, s)


def shoe(x, p, s):
    # The front and rear boot have separate ground contacts at the toe and heel.
    a = 0.14 * s - 0.14
    right = X * cos(a) - P * sin(a)
    fore = P * cos(a) + X * sin(a)

    def at(x0, y, d):
        return pt(x, y, p) + x0 * right + d * fore

    def loft(name, rows, pal, th=0.18, fold=0):
        def ring(t, u):
            y, dc, w, r = cat(rows, t)
            b = tau * u
            creases = 0.7 * sin(b * 3 + 10 * t) + 0.4 * cos(14 * t - b * 2)
            k = fold * creases
            pt0 = at((w + k) * sin(b), y, dc + (r + k) * cos(b))
            h = (
                0.48
                - 0.18 * sin(b)
                + 0.21 * cos(b)
                + 0.12 * (1 - t)
                + 0.08 * fold * creases
                - 0.19 * clamp(-creases * 5) * fold
            )
            if pal is boot:
                h = 0.22 + 0.095 * cos(2 * b) + 0.16 * sin(2.7 * t) + 0.055 * sin(4 * b)
                if name.endswith("toe"):
                    h += (
                        0.32
                        * exp(-(((sin(b) + 0.41) / 0.61) ** 2) - ((t - 0.46) / 0.19) ** 2)
                        * clamp(2 * cos(b))
                    )
            else:
                h += 0.079 * cos(b) - 0.1 * clamp((0.48 - t) * 4)
            return pt0, band(pal, h)

        grid(name, ring, 35, 68, caps=True, threshold=th)
        return ring

    loft(
        "Boot · block heel",
        [(1372, -20, 32, 28), (1391, -24, 31, 26), (1421, -27, 29, 23), (1431, -27, 29, 23)],
        boot,
    )
    loft(
        "Boot · patent sole",
        [(1390, 64, 40, 47), (1410, 68, 47, 55), (1425, 68, 47, 55), (1431, 68, 46, 54)],
        boot,
    )
    loft(
        "Boot · instep",
        [
            (1266, 1, 41, 41),
            (1290, 1, 50, 47),
            (1327, 2, 43, 42),
            (1352, 7, 42, 51),
            (1375, 22, 44, 69),
            (1392, 35, 46, 84),
            (1406, 48, 45, 73),
        ],
        lace,
        0.21,
        0.96,
    )
    toe = loft(
        "Boot · patent toe",
        [(1375, 81, 11, 11), (1381, 85, 29, 27), (1392, 86, 39, 33), (1405, 83, 46, 40), (1418, 84, 46, 39)],
        boot,
    )
    for u in (0.047, 0.957):
        line(
            "Boot · catchlight",
            [toe(t, u + t * 0.12 - 0.11)[0] + 2 * P for t in np.linspace(0.375, 0.49, 11)],
            [0.18 + 1.56 * sin(pi * i / 10) for i in range(11)],
            "#eee1f6",
        )
    for y, rad in [(1417, 1.8), (1421, 1.26)]:
        line(
            "Boot · welt",
            [at(47 * sin(b), y, 68 + 56 * cos(b)) for b in np.linspace(0, tau, 84)],
            rad,
            "#0c0912" if y == 1417 else "#514757",
        )
    for j in range(4):
        h = 1321 + 12 * j
        d = [47, 46, 52, 68, 87][j]
        for k in (-1, 1):
            eyelet = at(k * 18, h, d)
            egg("Boot · eyelet", eyelet, [4, 4, 4], boot)
            line(
                "Boot · crisscross",
                [eyelet, at(0, h + 8, d + 8 + 2 * j), at(-k * 18, h + 16, [46, 52, 68, 87][j])],
                2.8,
                ink,
            )
    frill("Boot · scalloped collar", at(0, 1300, 0), right, fore, -Y, 47, 23, ivory, 10, 4)
    for k in (-1, 1):
        path = [
            at(k * f, 1317 + h, 54) for f, h in [(0, 0), (20, -10), (32, -6), (23, 8), (0, 0), (4, 9), (14, 30)]
        ]
        line("Boot · knotted ribbon", path, 5, ink)
        line("Boot · satin thread", [p + fore * 4.5 for p in path], 1, flounce[3])
    egg("Boot · knot", at(0, 1318, 55), [9, 9, 7], silk)
