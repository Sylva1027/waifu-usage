"""Silhouette refinement at the crown and below each ear."""

from math import cos, exp, pi, sin

import bpy
from studio import blend, cat, clamp, local, model, palette, quads, section, stroke, use


def trim():
    for ob in bpy.context.scene.objects:
        if ob.name.startswith(("Indigo • 0 5", "Indigo • 1 5")):
            sign = -1 if "0 5" in ob.name else 1
            for p in ob.data.vertices if ob.type == "MESH" else ob.data.splines[0].points:
                strength = clamp((p.co.z + 2.45) / 1.06)
                p.co.x -= sign * 0.73 * strength * strength * (3 - 2 * strength)
        elif ob.name.startswith(("Crown • foundation", "Mantle ")):
            for p in ob.data.vertices:
                x, y, z = p.co
                if z < 2.29:
                    continue
                t = clamp((z - 2.29) / 0.32)
                p.co.z = z - 0.116 * t * t * (3 - 2 * t)
            ob.data.update()


def strand(sign, label, rows, seed, sky=1.0, stroke_width=0.98):
    # Each section runs from the back towards the front of a lock. Endpoints
    # are buried in the mantle. A wider, rounded ridge carries the highlight.
    n = 114
    m = 32
    verts = []
    colors = []
    seam = []
    for i in range(n + 1):
        t = i / n
        y, x, d, width, ridge, slant = cat(rows, t)
        for j in range(m):
            a = 2 * pi * j / m
            v = cos(a)
            u = sin(a)
            xx = x + ridge * v + slant * u
            depth = d + max(0.1, width) * u
            verts.append(local(sign * xx, y, depth))
            if j == 6:
                seam.append(verts[-1])
            c = palette(
                [
                    (195, "#181222"),
                    (313, "#281f31"),
                    (368, "#33283f"),
                    (443, "#282234"),
                    (541, "#211829"),
                    (619, "#282038"),
                    (765, "#252855"),
                ],
                y,
            )
            light = 0.65 * exp(-(((u + 0.22 - 0.13 * sin(t * 5 + seed)) / 0.4) ** 2))
            c = blend(c, "#4d415b", light * sky * 0.45)
            c = blend(c, "#120d1c", 0.72 * clamp((0.57 - v) * 2))
            c = blend(c, "#180f26", clamp((u - 0.42 + 0.11 * cos(seed + t * 10)) * 10) * 0.31)
            # Broken graphic bands of reflected violet.
            band = y - 360 + 7 * cos(seed) + 8 * sin(depth * 0.054) + 18 * abs((depth * 0.082 + 0.5) % 1 - 0.5)
            spec = clamp((16 + 5 * sin(0.21 * depth) - abs(band)) * 0.54) * clamp(1.6 * v) * sky
            c = blend(c, "#846889", 0.32 * spec)
            streak = exp(-(((u - 0.22 - 0.16 * sin(t * 9 + seed)) / 0.081) ** 2)) * clamp(v)
            c = blend(c, "#0e0c19", streak * 0.32 * clamp(sin(t * 8 + seed) + 0.5))
            c = blend(c, "#a996b7", streak * 0.17 * clamp(cos(t * 8 + seed)))
            rim = exp(-(((u + 0.59 + 0.16 * sin(t * 6 + seed)) / 0.1) ** 2))
            c = blend(c, "#917caa", rim * sky * 0.29 * clamp(v * 1.4) * (0.65 + 0.35 * sin(7 * t)))
            c = blend(c, "#97a1cd", 0.18 * clamp((y - 510) / 230) * clamp(v) * sky)
            colors.append(c)
    faces = quads(n + 1, m, True)
    faces.extend([tuple(range(m - 1, -1, -1)), tuple(range(n * m, (n + 1) * m))])
    if sign < 0:
        faces = [face[::-1] for face in faces]
    model("Mantle • " + label, verts, faces, colors, ink=0.18, edge="#110c1a")
    stroke(
        "Mantle • " + label + " • ink",
        seam,
        [stroke_width * sin(pi * i / n) ** 0.6 for i in range(n + 1)],
        "#130d1d",
    )


def build():
    section("03b | Temple waves")
    use("GLM • Head")
    trim()
    # Vertical coordinate, outer side distance, depth (positive towards nose), width, thickness, slant.
    strand(
        -1,
        "Nightfall",
        [
            (220, 133, 12, 11, 11, 2),
            (299, 204, -48, 37, 17, 4),
            (369, 222, -85, 43, 19, 6),
            (458, 226, -95, 47, 18, 7),
            (523, 223, -88, 42, 22, 9),
            (566, 226, -112, 33, 20, 6),
            (602, 232, -137, 21, 18, 6),
            (673, 224, -157, 0.2, 0.3, 0.2),
        ],
        1.8,
        1.14,
    )
    strand(
        -1,
        "Willow",
        [
            (223, 164, 43, 13, 10, 0),
            (309, 206, -4, 28, 17, 1),
            (393, 226, -47, 42, 19, 7),
            (452, 227, -47, 44, 21, 12),
            (513, 226, -45, 42, 19, 5),
            (552, 232, -18, 37, 18, 6),
            (586, 239, 12, 23, 14, 7),
            (611, 236, 61, 0.1, 0.2, 0),
        ],
        2.8,
        0.94,
    )
    strand(
        -1,
        "Orchid",
        [
            (202, 130, 72, 2, 4, 0),
            (287, 191, 59, 27, 19, -8),
            (359, 211, 37, 40, 32, -11),
            (426, 218, 14, 33, 30, -8),
            (484, 225, 19, 37, 26, -5),
            (535, 225, 33, 29, 26, -8),
            (567, 213, 58, 22, 19, -8),
            (599, 163, 93, 0.1, 0.1, 0),
        ],
        1.3,
        1.18,
        1.27,
    )
    strand(
        -1,
        "Petal",
        [
            (289, 177, 99, 9, 7, 0),
            (367, 200, 91, 24, 24, -11),
            (441, 211, 77, 32, 29, -11),
            (504, 202, 77, 27, 34, -9),
            (542, 185, 96, 21, 27, -5),
            (583, 129, 124, 0.1, 0.1, 0),
        ],
        3,
        1.06,
    )
    strand(
        1,
        "Evening",
        [
            (250, 161, -45, 12, 9, 0),
            (323, 194, -88, 35, 18, 8),
            (399, 211, -93, 45, 23, 9),
            (464, 222, -91, 50, 26, 8),
            (521, 231, -79, 48, 24, 7),
            (585, 236, -50, 48, 29, 12),
            (646, 248, -69, 32, 26, -1),
            (723, 280, -131, 13, 23, -5),
            (770, 318, -128, 0.1, 0.1, 0),
        ],
        2.2,
        1.07,
        1.42,
    )
    strand(
        1,
        "Velvet",
        [
            (251, 157, 41, 10, 8, 4),
            (334, 196, 38, 24, 18, 8),
            (391, 215, -2, 32, 26, 2),
            (458, 261, -43, 45, 33, 14),
            (532, 260, -40, 41, 30, 12),
            (586, 251, -23, 37, 30, 8),
            (639, 246, -23, 18, 17, 7),
            (677, 254, -66, 0.1, 0.1, 0),
        ],
        3.6,
        0.94,
    )
    strand(
        1,
        "Fold",
        [
            (270, 144, 11, 12, 6, 2),
            (353, 178, 74, 24, 20, 7),
            (391, 221, 80, 24, 27, -14),
            (467, 262, 27, 37, 39, -12),
            (522, 262, 18, 41, 44, -6),
            (589, 246, 35, 24, 42, -9),
            (625, 232, 73, 19, 30, -5),
            (649, 217, 98, 0.1, 0.2, 0),
        ],
        4,
        1.03,
    )

    strand(
        -1,
        "Twilight",
        [
            (343, 200, -6, 10, 4, 0),
            (411, 225, -73, 24, 16, 2),
            (487, 228, -75, 26, 21, 5),
            (546, 239, -65, 24, 26, 4),
            (602, 248, -33, 17, 15, 5),
            (632, 269, 2, 0.3, 0.3, 0),
        ],
        0.2,
        1.0,
        0.94,
    )
    strand(
        1,
        "Bluebell",
        [
            (266, 167, 74, 7, 5, 2),
            (358, 217, 63, 17, 13, 2),
            (407, 253, 36, 24, 28, -6),
            (475, 277, -4, 23, 24, 3),
            (522, 274, -16, 19, 22, -1),
            (561, 273, 2, 14, 19, 5),
            (596, 276, 28, 0.2, 0.2, 0),
        ],
        6,
        0.94,
    )

    strand(
        1,
        "Twist",
        [
            (335, 209, 29, 8, 3, 3),
            (389, 248, 42, 17, 17, -3),
            (458, 284, -8, 27, 23, 1),
            (515, 296, -40, 14, 13, -1),
            (550, 292, -53, 7, 6, -2),
            (577, 289, -39, 0.3, 0.3, 0),
        ],
        0.9,
        1.14,
        0.95,
    )
    strand(
        -1,
        "Wisp",
        [
            (337, 204, 80, 7, 3, 0),
            (389, 224, 82, 18, 17, -7),
            (444, 223, 66, 23, 22, -4),
            (493, 223, 63, 18, 21, 0),
            (539, 211, 76, 13, 14, -3),
            (577, 183, 98, 0.3, 0.3, 0.2),
        ],
        0.3,
        1.2,
        1.2,
    )

    # Two fine curls trace the lower cheek and close the gap beneath the ear.
    for sign in (-1, 1):
        strand(
            sign,
            "Temple curl",
            [
                (375, 154, 87, 6, 8, -1),
                (457, 185, 70, 24, 21, -10),
                (501, 188, 63, 26, 23, -12),
                (538, 181, 55, 28, 21, -6),
                (567, 174, 63, 26, 26, -8),
                (593, 166, 79, 18, 19, -6),
                (613, 144, 101, 10, 13, -6),
                (622, 115, 129, 0.2, 0.2, 0),
            ],
            2.15,
            1.1,
            1.02,
        )
