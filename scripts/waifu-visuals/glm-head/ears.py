"""Asymmetric folded fox ears with convex backs, rolled rims and tufts."""

from math import cos, hypot, pi, sin, sqrt

import bpy
from studio import (
    BONES,
    blend,
    cat,
    clamp,
    interpolate,
    model,
    palette,
    part,
    quads,
    section,
    stroke,
    use,
    xyz,
)

# Each cross-section carries three knots: upper fur edge, top of the
# concha and lower silhouette. Leading edge rolls out over the ear bowl.
near = [
    (58, 183, 59, 186, 59, 187, 31, 2),
    (91, 182, 101, 197, 88, 222, 33, 19),
    (153, 174, 177, 218, 134, 267, 34, 41),
    (216, 168, 233, 235, 182, 309, 32, 58),
    (270, 158, 268, 253, 213, 334, 27, 67),
    (339, 154, 315, 275, 258, 348, 22, 72),
    (388, 152, 344, 278, 299, 353, 13, 75),
    (430, 168, 397, 272, 349, 380, -18, 60),
    (450, 194, 434, 296, 382, 361, -43, 15),
]
far = [
    (900, 114, 900, 116, 900, 118, -173, 1),
    (858, 128, 870, 142, 899, 163, -163, 18),
    (807, 143, 829, 183, 893, 207, -139, 39),
    (748, 165, 800, 216, 880, 271, -106, 57),
    (703, 189, 762, 257, 856, 330, -87, 68),
    (670, 215, 736, 298, 831, 364, -64, 71),
    (646, 238, 708, 319, 803, 392, -46, 73),
    (620, 271, 672, 339, 768, 415, -31, 65),
    (578, 295, 618, 350, 717, 434, -19, 25),
]


def smoothstep(x):
    t = clamp(x)
    return t * t * (3 - 2 * t)


# The outer turns are asymmetric. The little tufts turn back toward
# the tip at a few selected points, rather than forming identical teeth.
upperL = [
    (0, 58, 183),
    (0.125, 98, 182),
    (0.26, 157, 174),
    (0.268, 151, 170),
    (0.405, 245, 163),
    (0.413, 236, 157),
    (0.53, 309, 155),
    (0.62, 366, 151),
    (0.74, 390, 155),
    (0.89, 431, 169),
    (1, 450, 194),
]
lowerL = [
    (0, 58, 184),
    (0.07, 82, 215),
    (0.13, 99, 232),
    (0.14, 91, 227),
    (0.24, 129, 265),
    (0.301, 152, 280),
    (0.31, 137, 278),
    (0.39, 184, 309),
    (0.40, 170, 307),
    (0.485, 210, 327),
    (0.50, 199, 329),
    (0.56, 229, 337),
    (0.57, 219, 342),
    (0.65, 250, 347),
    (0.66, 241, 352),
    (0.76, 299, 354),
    (0.87, 349, 380),
    (1, 382, 361),
]
upperR = [
    (0, 901, 114),
    (0.124, 853, 130),
    (0.27, 788, 151),
    (0.39, 738, 169),
    (0.51, 699, 193),
    (0.63, 665, 220),
    (0.73, 648, 235),
    (0.87, 616, 274),
    (1, 578, 295),
]
lowerR = [
    (0, 901, 114),
    (0.13, 898, 163),
    (0.222, 891, 195),
    (0.24, 898, 185),
    (0.325, 889, 235),
    (0.375, 877, 268),
    (0.39, 887, 261),
    (0.46, 865, 307),
    (0.47, 873, 302),
    (0.54, 850, 333),
    (0.55, 859, 330),
    (0.623, 833, 357),
    (0.637, 847, 352),
    (0.705, 814, 383),
    (0.725, 827, 377),
    (0.79, 796, 401),
    (0.86, 770, 420),
    (1, 717, 434),
]


def contour(knots, t):
    for a, b in zip(knots, knots[1:]):
        if t <= b[0]:
            f = (t - a[0]) / (b[0] - a[0])
            return a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f
    return knots[-1][1:]


def pt(rows, t, s, back=False):
    u1, v1, um, vm, u2, v2, d, h = cat(rows, t)
    if s < 0.405:
        k = s / 0.405
        x = u1 + (um - u1) * k
        y = v1 + (vm - v1) * k
    else:
        k = (s - 0.405) / 0.595
        x = um + (u2 - um) * k
        y = vm + (v2 - vm) * k
    h = max(0.1, h)
    if back:
        z = -h * sqrt(max(0, 4 * s * (1 - s))) * 1.24
    else:
        z = (
            h
            * interpolate(
                [
                    (0.0, 0),
                    (0.055, 0.52),
                    (0.18, 0.86),
                    (0.32, 1),
                    (0.395, 0.92),
                    (0.45, 0.53),
                    (0.54, 0.24),
                    (0.66, 0.12),
                    (0.78, 0.16),
                    (0.91, 0.36),
                    (0.964, 0.29),
                    (1.0, 0.0),
                ],
                s,
            )[0]
        )
    if s < 0.29 or s > 0.72:
        top = s < 0.29
        k = clamp(1 - s / 0.29 if top else 1 - (1 - s) / 0.28)
        a, b = contour((upperL if top else lowerL) if rows is near else (upperR if top else lowerR), t)
        x += k * (a - (u1 if top else u2))
        y += k * (b - (v1 if top else v2))
    return x, y, d + z


def color(t, s, back):
    ph = t + 2.55 * s
    wobble = 0.62 * abs(2 * ((ph * 3.3) % 1) - 1) + 0.34 * abs(2 * ((ph * 7 + 2 * t) % 1) - 1)
    if back:
        c = palette(
            [(0.0, "#776589"), (0.1, "#43384f"), (0.6, "#2d253b"), (0.85, "#251d31"), (1.0, "#5c5268")], s
        )
        c = blend(c, "#5c4b6a", clamp((0.23 - t) * 2.2))
        return blend(c, "#9780af", 0.20 * clamp(1.7 - t * 2) * wobble)
    if s < 0.414:
        c = palette(
            [
                (0, "#170e21"),
                (0.035, "#827297"),
                (0.069, "#544564"),
                (0.14, "#2c2637"),
                (0.27, "#332b40"),
                (0.39, "#1e1728"),
                (0.408, "#100b1a"),
            ],
            s,
        )
        c = blend(c, "#78628e", 0.31 * clamp((s - 0.18) * -7 + wobble * 2 - 1))
        c = blend(c, "#130e20", 0.29 * clamp(t * 2) * wobble)
    else:
        c = palette(
            [
                (0.414, "#271833"),
                (0.445, "#433553"),
                (0.54, "#706081"),
                (0.7, "#82739a"),
                (0.875, "#9683a5"),
                (0.96, "#665576"),
                (1, "#251b36"),
            ],
            s,
        )
        c = blend(c, "#261e34", clamp((0.4 - t) * 1.45))
        c = blend(c, "#ede0ec", 0.15 * wobble)
        c = blend(c, "#372845", clamp((t - 0.51) * 2.5) * 0.97)
    return c


def pinna(rows, tag):
    verts = []
    colors = []
    n = 258
    m = 88
    for j in range(n + 1):
        t = j / n
        for i in range(m):
            b = i / (m / 2)
            s = 1 - abs(b - 1)
            verts.append(pt(rows, t, s, b > 1))
            c = color(t, s, b > 1)
            if b <= 1:
                k = 1.2 if rows is near else -0.75
                tooth = 1 - abs(2 * ((t * 7.2 + s * k) % 1) - 1)
                if s < 0.405:
                    streak = clamp((0.15 + tooth * 0.04 - s) * 10)
                    c = blend(c, "#9786b4", 0.51 * streak * clamp((t - 0.17) * 5) * clamp(1 - s * 4.5))
                    c = blend(c, "#0d0b19", 0.34 * clamp((tooth * 0.14 + s - 0.32) * 8))
                else:
                    c = blend(c, "#3b3348", 0.37 * clamp((s - 0.85 + tooth * 0.07) * 10))
            colors.append(c)
    f = quads(n + 1, m, True, True)
    f.extend([tuple(range(m - 1, -1, -1)), tuple(range(m * n, (n + 1) * m))])
    model("Pinna • " + tag, verts, f, colors, ink=0.135, edge="#0e0b18")
    for s, thickness in [(0, 2.9), (0.40, 1.7), (1, 2.7)]:
        edge_points = [pt(rows, i / 258, s) for i in range(259)]
        stroke(
            "Ear • ink",
            edge_points,
            [thickness * (0.58 + 0.48 * sin(pi * i / 258)) for i in range(259)],
            "#100b19",
        )


def plume(tag, root, tip, r, shade, curve=0.0, edge=0.0, thick=7.0, bare=False):
    # A shaped spear with a peaked section. The pointed end bends very
    # slightly back towards the bowl. Every tuft has a solid underside.
    x, y, d = root
    a, b, h = tip
    length = hypot(a - x, b - y)
    nx = (y - b) / length
    ny = (a - x) / length
    p = []
    c = []
    hem = [[], []]
    n = 25
    m = 20
    for j in range(n + 1):
        t = j / n
        w = (0.73 + 0.82 * sin(pi * t)) * max(0.003, 1 - t**1.32)
        q = curve * 4 * t * (1 - t)
        u = x + (a - x) * t + nx * q
        v = y + (b - y) * t + ny * q
        z = d + (h - d) * t + thick * sin(pi * t) * 0.71
        for i in range(m):
            yaw = i * 2 * pi / m
            o = cos(yaw)
            f = sin(yaw)
            k = r * w * o
            p.append((u + nx * k, v + ny * k, z + thick * w * f))
            cc = palette(shade, clamp(t + 0.09 * o - 0.11 * o * o))
            cc = blend(cc, "#31223c", clamp(1 - f) * (0.20 if not bare else 0.055))
            if bare:
                k = smoothstep((0.47 + 0.19 * o + 0.06 * sin(8 * o) - t) * 12)
                cc = blend(cc, "#796695", 0.35 * k)
                cc = blend(cc, "#fff7fe", 0.42 * smoothstep((t - 0.57 + 0.14 * o) * 17))
            c.append(cc)
            if i == 0:
                hem[0].append(p[-1])
            if i == m // 2:
                hem[1].append(p[-1])
    faces = quads(n + 1, m, True)
    faces.extend([tuple(range(m - 1, -1, -1)), tuple(range(m * n, (n + 1) * m))])
    model(tag, p, faces, c, ink=0.066, edge="#392d46")
    if edge:
        for hh in hem:
            stroke(
                tag + " • edge",
                hh,
                [edge * (0.14 + 0.86 * t / n) for t in range(n + 1)],
                "#201624" if not bare else "#9583a7",
            )


dark = [(0, "#120d1a"), (0.43, "#2a2231"), (0.73, "#322a3f"), (0.89, "#241f32"), (1.0, "#201927")]
silk = [(0, "#21182d"), (0.26, "#392d47"), (0.75, "#74658b"), (1.0, "#9a86ac")]
ivory = [(0, "#584473"), (0.26, "#b49fc9"), (0.38, "#c1aecb"), (0.66, "#fff6f5"), (1.0, "#fff9fa")]
lavender = [(0, "#675079"), (0.31, "#b49cc9"), (0.66, "#eee0ed"), (1.0, "#e6d9ee")]


def build():
    for i, (rows, name) in enumerate([(near, "left"), (far, "right")]):
        section("02 | Fox ear · " + name)
        pivot = part("Ear · " + name, xyz(*pt(rows, 0.78, 0.53)), BONES["GLM • Head"])
        bpy.context.view_layer.update()
        use(pivot.name)
        pinna(rows, name)
        if not i:
            for j, (tip, r, cr) in enumerate(
                [
                    ((179, 221, 54), 24, 4),
                    ((178, 254, 56), 24, -1),
                    ((189, 285, 57), 26, 1),
                    ((217, 323, 57), 24, 13),
                    ((225, 338, 60), 26, 12),
                    ((247, 348, 56), 20, 9),
                ]
            ):
                plume("Fur • pearl", (328, 286 + j * 7, 55), tip, r, lavender, cr, 1.06, 11, True)
            for j, (tip, r, cr) in enumerate(
                [
                    ((192, 247, 75), 19, 5),
                    ((244, 262, 85), 16, 6),
                    ((200, 281, 78), 21, 6),
                    ((218, 313, 79), 18, 8),
                    ((235, 332, 81), 17, 7),
                ]
            ):
                plume("Fur • white", (319, 286 + 6 * j, 74), tip, r, ivory, cr, 0.38, 10, True)
            for j, (tip, r) in enumerate(
                [((208, 236, 76), 20), ((225, 247, 104), 13), ((256, 263, 105), 17), ((273, 277, 109), 16)]
            ):
                plume("Ear fold", (350, 210 + 10 * j, 99), tip, r * 1.23, dark, 4.9, 1.51, 9)
        else:
            for j, (tip, r, k) in enumerate(
                [
                    ((819, 217, -73), 23, 10),
                    ((839, 227, -55), 20, 7),
                    ((865, 248, -32), 23, -5),
                    ((870, 278, -22), 24, -4),
                    ((859, 314, -8), 28, -7),
                    ((846, 342, 1), 24, -10),
                ]
            ):
                plume("Fur • pearl", (730, 346 + j * 3, 12), tip, r, lavender, k, 1.1, 12, True)
            for j, (tip, r, k) in enumerate(
                [
                    ((797, 238, -37), 16, 6),
                    ((821, 247, -44), 18, 7),
                    ((848, 255, -20), 17, 3),
                    ((854, 285, -8), 18, 4),
                    ((849, 308, 2), 18, -3),
                    ((826, 330, 8), 17, -6),
                ]
            ):
                plume("Fur • white", (724, 314 + j * 8, 37), tip, r, ivory, k, 0.34, 10, True)
            for j, (tip, r) in enumerate(
                [((843, 165, -110), 17), ((818, 193, -49), 18), ((786, 233, -1), 16), ((759, 263, 4), 17)]
            ):
                plume("Ear fold", (681, 216 + 13 * j, 53), tip, r * 1.08, dark, -5, 1.46, 10)
