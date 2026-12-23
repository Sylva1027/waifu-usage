"""Smooth, swept ear bowls with layered inner fur and tapered edge locks."""

from math import cos, exp, pi, sin, sqrt

import bpy
from ears import far, near
from studio import (
    BONES,
    blend,
    cat,
    clamp,
    interpolate,
    model,
    palette,
    quads,
    section,
    stroke,
    use,
)


def shell(rows, t, s, back=False):
    u, v, a, b, x, y, d, h = cat(rows, t)
    # A single section runs over the leading ridge, through the concha and
    # around the heel. The heel continues into the back without a ridge line.
    if rows is near:
        d -= 58 * (1 - t) ** 2
    else:
        d -= 12 * (1 - t) ** 2
    h = max(0.1, h)
    edge = 2 * s * (1 - s) / (0.405 * 0.595)
    U = u + (x - u) * s + 0.5 * edge * (a - u - (x - u) * 0.405)
    V = v + (y - v) * s + 0.5 * edge * (b - v - (y - v) * 0.405)
    if back:
        lift = -1.03 * sqrt(max(0, 4 * s * (1 - s)))
    else:
        lift = interpolate(
            [
                (0.0, 0),
                (0.04, 0.46),
                (0.13, 0.80),
                (0.305, 0.966),
                (0.37, 0.96),
                (0.42, 0.77),
                (0.486, 0.41),
                (0.59, 0.18),
                (0.69, 0.128),
                (0.78, 0.185),
                (0.89, 0.33),
                (0.966, 0.27),
                (1.0, 0.0),
            ],
            s,
        )[0]
    return U, V, d + h * lift


def pigment(t, s, back):
    # Lengthwise brushwork converges at the tip.
    f = s + 0.036 * sin(3.2 * t + s * 3.7) + 0.017 * sin(6 * t + 4 * s)
    tufts = 0.75 * abs(2 * ((f * 6.71 + 0.22 * t) % 1) - 1) + 0.25 * abs(2 * ((f * 13.6 - 0.61 * t) % 1) - 1)
    if back:
        c = palette(
            [
                (0, "#40334f"),
                (0.16, "#393048"),
                (0.45, "#30283f"),
                (0.71, "#30263b"),
                (0.95, "#493b57"),
                (1, "#524160"),
            ],
            s,
        )
        c = blend(c, "#a490b9", 0.19 * exp(-(((t + 0.3 * tufts - 0.3) / 0.22) ** 2)))
        c = blend(c, "#151224", clamp((t - 0.44 + tufts * 0.09) * 1.27))
        c = blend(c, "#8d779f", 0.30 * clamp((s - 0.71) * 5) * clamp((0.7 - t) * 6) * tufts)
    elif s < 0.43:
        c = palette(
            [
                (0, "#272034"),
                (0.055, "#77648b"),
                (0.097, "#41334d"),
                (0.21, "#272133"),
                (0.32, "#2f263b"),
                (0.407, "#1c1626"),
                (0.43, "#170f20"),
            ],
            s,
        )
        c = blend(c, "#766385", clamp((0.44 - t + tufts * 0.27) * 3.8) * 0.22 * tufts)
        c = blend(c, "#100b19", 0.38 * clamp((tufts * 0.38 + t - 0.32) * 1.67))
    else:
        c = palette(
            [
                (0.43, "#21172b"),
                (0.47, "#44374f"),
                (0.56, "#74648a"),
                (0.77, "#8d779f"),
                (0.925, "#5d4b71"),
                (1, "#524160"),
            ],
            s,
        )
        c = blend(c, "#362643", clamp((0.37 - t) * 1.9))
        c = blend(c, "#e8d5ee", 0.19 * tufts)
        c = blend(c, "#21172e", clamp((t - 0.43 + tufts * 0.08) * 2.3))
    if not back and 0.11 < s < 0.4:
        c = blend(c, "#84799b", 0.2 * clamp((tufts - 0.50) * 8) * clamp(1.0 - t))
    if back:
        c = blend(c, "#9584ae", 0.13 * clamp((tufts - 0.62) * 7) * clamp(1.09 - t))
    return c


def pinna(rows, tag):
    n, m = 150, 126
    p = []
    c = []
    for j in range(n + 1):
        t = j / n
        for i in range(m):
            s = 0.5 - 0.5 * cos(2 * pi * i / m)
            p.append(shell(rows, t, s, i > m / 2))
            c.append(pigment(t, s, i > m / 2))
    faces = quads(n + 1, m, True, True)
    faces.extend([tuple(range(m - 1, -1, -1)), tuple(range(n * m, (n + 1) * m))])
    model("Pinna • " + tag, p, faces, c, ink=0.235, edge="#191222")
    for s, size in [(0, 2.12), (0.41, 1.92)]:
        stroke(
            "Ear • sweep",
            [shell(rows, i / n, s) for i in range(n + 1)],
            [size * (0.13 + 0.94 * sin(i * pi / n) ** 0.48) for i in range(n + 1)],
            "#170e20",
        )


def tuft(name, start, arc, tip, r, h, colors):
    m, n = 20, 28
    p = []
    c = []
    dx, dy = tip[0] - start[0], tip[1] - start[1]
    span = sqrt(dx * dx + dy * dy)
    for j in range(n + 1):
        t = j / n
        center = [x * (1 - t) ** 2 + y * 2 * t * (1 - t) + z * t * t for x, y, z in zip(start, arc, tip)]
        w = max(0.001, sin(pi * t) ** 0.97 * (1.02 + 0.39 * cos(pi * t)))
        for i in range(m):
            a = 2 * pi * i / m
            lateral = r * w * cos(a)
            p.append(
                (center[0] - dy / span * lateral, center[1] + dx / span * lateral, center[2] + h * w * sin(a))
            )
            q = t + 0.151 * cos(a) - 0.088 * cos(a) ** 2 + 0.043 * sin(3 * a)
            clr = palette(colors, q)
            clr = blend(clr, "#251535", 0.11 * clamp(1 - sin(a)) * clamp((1 - t) * 3))
            c.append(clr)
    faces = quads(n + 1, m, True)
    faces.extend([tuple(range(m - 1, -1, -1)), tuple(range(n * m, (n + 1) * m))])
    model(name, p, faces, c, ink=0.052, edge=colors[0][1])


ivory = [
    (0, "#6d5686"),
    (0.28, "#b7a1c8"),
    (0.36, "#d0bada"),
    (0.59, "#dbc8e2"),
    (0.68, "#fff9f7"),
    (1, "#fff8f8"),
]
pearl = [(0, "#57416d"), (0.31, "#9b86b1"), (0.56, "#af9aba"), (0.78, "#decee5"), (1, "#e6d9ec")]
dark = [(0, "#201a2c"), (0.41, "#30273c"), (0.61, "#2d2435"), (0.96, "#21192a"), (1, "#191022")]


def coat(rows):
    if rows is near:
        for i, tip in enumerate(
            [(186, 227, 33), (168, 254, 31), (188, 287, 35), (203, 318, 34), (229, 327, 29), (242, 341, 19)]
        ):
            tuft(
                "Fur • pearl",
                (349, 222 + i * 8, 12),
                (242 + i * 9, 263 + i * 8, 84),
                tip,
                32 - i * 0.8,
                16,
                pearl,
            )
        for i, tip in enumerate(
            [(198, 226, 40), (181, 255, 43), (191, 283, 57), (204, 317, 58), (229, 308, 62), (243, 330, 52)]
        ):
            tuft("Fur • soft", (350, 203 + i * 6, 25), (273, 273 + i * 6, 104), tip, 28 - i * 0.67, 14, ivory)
        for i, tip in enumerate(
            [(174, 215, 44), (203, 229, 60), (230, 236, 72), (256, 254, 85), (278, 272, 91)]
        ):
            tuft("Ear fold", (360, 175 + i * 10, 23), (294, 207 + 13 * i, 131), tip, 24 - i, 14, dark)
    else:
        for i, tip in enumerate(
            [
                (819, 203, -88),
                (827, 217, -84),
                (853, 244, -73),
                (860, 278, -57),
                (851, 310, -46),
                (835, 339, -30),
                (807, 356, -27),
            ]
        ):
            tuft("Fur • pearl", (710, 358 + i * 4, -72), (764, 299 + i * 14, 30), tip, 26 - i * 0.85, 15, pearl)
        for i, tip in enumerate(
            [
                (807, 223, -65),
                (836, 242, -61),
                (841, 258, -51),
                (852, 284, -47),
                (829, 308, -27),
                (824, 322, -15),
            ]
        ):
            tuft("Fur • soft", (718, 362 + i * 3, -64), (751, 283 + i * 15, 71), tip, 31 - i * 0.71, 15, ivory)
        for i, tip in enumerate(
            [(850, 155, -112), (815, 188, -54), (812, 214, -36), (776, 238, -7), (751, 264, 2)]
        ):
            tuft("Ear fold", (628, 265 + i * 10, -50), (717, 191 + i * 15, 82), tip, 24 - i * 1.22, 10, dark)
    # Fitted short tips on the outside of the brow and lower heel.
    edge = [(0, "#201b2d"), (0.4, "#3d324a"), (0.73, "#544565"), (1, "#332739")]
    if rows is near:
        tips = [
            (0.244, (120, 262, -2)),
            (0.37, (159, 305, 11)),
            (0.478, (192, 323, 21)),
            (0.566, (226, 343, 19)),
        ]
        tuft("Outer crest", (324, 189, 1), (245, 172, 20), (151, 169, 7), 14, 12, edge)
    else:
        tips = [
            (0.19, (898, 190, -145)),
            (0.386, (887, 268, -101)),
            (0.495, (860, 320, -79)),
            (0.63, (842, 362, -44)),
        ]
    for i, (t, tip) in enumerate(tips):
        start = shell(rows, t + 0.22, 0.80, True)
        p = shell(rows, t + 0.11, 0.89)
        a = (p[0], p[1], p[2] - 20)
        tuft("Outer crest", start, a, tip, 10 + i * 0.23, 6.5, edge)


def build():
    for side, rows in (("left", near), ("right", far)):
        parent = bpy.data.objects["Ear · " + side]
        section("02 | Fox ear · " + side)
        BONES[parent.name] = parent
        use(parent.name)
        for ob in list(parent.children):
            if ob.name.startswith(("Pinna •", "Ear •", "Fur •", "Ear fold", "Outer crest")):
                bpy.data.objects.remove(ob, do_unlink=True)
        pinna(rows, side)
        coat(rows)
