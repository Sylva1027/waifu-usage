"""Porcelain face, orbital contours, irises, lining and expression."""

from math import cos, exp, pi, sin, sqrt

from studio import (
    blend,
    clamp,
    interpolate,
    local,
    model,
    palette,
    quads,
    section,
    use,
    wrapline,
)

# Sections through the cranium and jaw. Values describe the two
# axes of each section in the unrolled drawing coordinate system.
rings = [
    (186, 490, 0.4, -16, 0.5),
    (213, 490, 106, -15, 105),
    (269, 491, 164, -11, 155),
    (353, 494, 192, -4, 195),
    (414, 496, 194, 0, 205),
    (465, 500, 189, 8, 198),
    (501, 507, 181, 17, 183),
    (532, 514, 171, 25, 170),
    (552, 520, 156, 33, 156),
    (570, 524, 141, 45, 137),
    (585, 526, 123, 59, 116),
    (599, 529, 108, 75, 91),
    (611, 535, 86, 97, 67),
    (621, 537, 62, 119, 39),
    (627, 539, 38, 134, 19),
    (630, 539, 21, 143, 8),
    (631, 539, 0.03, 143, 0.05),
]


def gaussian(t):
    return exp(-t * t)


def relief(u, v):
    return 9.1 * gaussian((u - 545) / 13) * gaussian((v - 546) / 10) + 1.8 * gaussian(
        (u - 542) / 17
    ) * gaussian((v - 584) / 9)


def skin(u, v):
    cx, rx, cz, rz = interpolate(rings, v)
    t = clamp((u - cx) / rx, -0.999, 0.999)
    return cz + rz * sqrt(1 - t * t) + relief(u, v)


def complexion(u, v, front):
    """Use the same paint for both the face and the movable eyelid surfaces."""
    t = clamp((0.94 - front) * 1.45)
    c = blend("#fce7e3", "#ffdacf", t * 0.38)
    c = blend(c, "#edaca3", clamp((0.72 - front) / 0.6) * 0.85)
    c = blend(c, "#efaca6", 0.52 * clamp((433 - v) / 80))
    c = blend(c, "#fabcac", 0.38 * gaussian((v - 480) / 21))
    c = blend(
        c,
        "#ffad9d",
        0.6 * gaussian((v - 550) / 29) * (gaussian((u - 435) / 50) + gaussian((u - 629) / 42)),
    )
    c = blend(c, "#fff7f3", 0.94 * clamp((0.59 - front) / 0.22) * clamp((v - 565) / 41))
    c = blend(c, "#fff9f1", 0.70 * clamp((v - 621) / 10))
    return c


def head():
    verts = []
    colors = []
    M = 224
    N = 165
    vv = [186 + 164 * i / 32 for i in range(32)] + [350 + 281 * sin(pi * j / 264) for j in range(133)]
    for v in vv:
        cx, rx, cz, rz = interpolate(rings, v)
        for i in range(M):
            a = 2 * pi * i / M
            u = cx + rx * sin(a)
            d = cz + rz * cos(a) + relief(u, v) * max(0, cos(a))
            verts.append((u, v, d))
            colors.append(complexion(u, v, cos(a)))
    faces = quads(N, M, True)
    faces.extend([tuple(range(M - 1, -1, -1)), tuple(range((N - 1) * M, N * M))])
    model("Face • cheeks and jaw", verts, faces, colors, ink=0.265, edge="#511922")
    # The rim shader follows the rotating silhouette without a baked-on jaw seam.


def spot(name, x, y, rx, ry, z, c, angle=0.0):
    # Curved spots follow the same surface even at a grazing angle.
    p = []
    ca, sa = cos(angle), sin(angle)
    for j in range(6):
        for k in range(24):
            a = k * pi / 12
            h = (j + 0.01) / 5
            u = x + h * (rx * cos(a) * ca - ry * sin(a) * sa)
            v = y + h * (rx * cos(a) * sa + ry * sin(a) * ca)
            p.append((u, v, z(u, v)))
    model(name, p, quads(6, 24, True), c)


def markings():
    for i, (u, v) in enumerate(
        [
            (419, 552),
            (427, 556),
            (439, 557),
            (449, 558),
            (459, 556),
            (603, 551),
            (611, 555),
            (619, 555),
            (630, 558),
            (638, 554),
            (645, 552),
        ]
    ):
        dt = -4 if i < 5 else (1 if i < 9 else 2.5)
        wrapline(
            "Blush %02d" % i,
            [(u - dt * 0.5, v - 7), (u, v), (u + dt * 0.5, v + 8)],
            [0.03, 0.6, 0.04],
            "#ffaf9f",
            lambda a, b: skin(a, b) + 0.34,
        )
    spot("Nose • shine", 544.7, 545.7, 6.4, 5.0, lambda a, b: skin(a, b) + 0.39, "#fff8f8")
    spot("Nose • tip", 545, 553, 1.2, 1.6, lambda a, b: skin(a, b) + 0.32, "#f8b9af")
    for i, pts in enumerate(
        [
            [(521.8, 582.2), (526, 584.5), (532, 586.4), (540, 587.5)],
            [(543, 587.6), (550, 586.8), (556, 585.0), (559.8, 582.6)],
        ]
    ):
        wrapline(
            "Smile • " + str(i),
            [(u, v + 0.8) for u, v in pts],
            [1.4, 1.34, 0.9, 0.1][:: 1 if not i else -1],
            "#fff9fa",
            lambda a, b: skin(a, b) + 0.46,
        )
        wrapline(
            "Smile • stroke " + str(i),
            pts,
            [1.13, 0.97, 0.62, 0.025][:: 1 if not i else -1],
            "#933325",
            lambda a, b: skin(a, b) + 1.1,
        )
    # A glimpse of the human ear, behind the temple.
    for side in (-1, 1):
        p = []
        c = []
        for j in range(26):
            t = (j / 25 - 0.5) * pi
            for i in range(36):
                a = pi * i / 18
                x = side * (152 + 21 * cos(t) * sin(a))
                y = 553 + 28 * sin(t)
                z = 77 + 19 * cos(t) * cos(a)
                p.append(local(x, y, z))
                c.append(blend("#ffcec5", "#ed9e96", clamp((cos(t) * cos(a) - 0.3) / 0.6)))
        model("Ear • side", p, quads(26, 36, True), c, ink=0.34, edge="#592c39")


# A surface is defined by an upper and lower spline. The eccentric iris
# and the corner patches share its exact depth, no billboards.
def strip(name, rows, fn, paint, m=55, n=10):
    p = []
    colors = []
    for j in range(n + 1):
        t = j / n
        for i in range(m + 1):
            u = rows[0][0] + (rows[-1][0] - rows[0][0]) * i / m
            top, bottom = interpolate(rows, u)
            v = top + (bottom - top) * t
            p.append((u, v, fn(u, v)))
            colors.append(paint(u, v, t) if callable(paint) else paint)
    model(name, p, quads(n + 1, m + 1, False, True), colors)


def eye(r):
    if not r:
        white = [
            (382, 490, 490),
            (392, 483, 512),
            (400, 481, 524),
            (411, 480, 531),
            (426, 480, 535.4),
            (446, 481, 535.8),
            (467, 483, 534.8),
            (483, 489, 533.4),
            (488, 494, 530),
            (490, 501, 523),
            (491, 505, 515),
            (491.4, 509, 509),
        ]
        iris = [
            (431.5, 490, 497),
            (433, 484, 511),
            (436, 484, 521),
            (442, 485, 530),
            (447, 486, 535.4),
            (457, 488, 535.1),
            (470, 490, 534.5),
            (482.4, 495, 533.5),
            (488, 499, 528),
            (490.8, 503, 520),
            (491.1, 509, 509.2),
        ]
        lashes = [
            (350, 482, 482.2),
            (363, 483, 490),
            (378, 480, 501),
            (386, 478, 497),
            (403, 475, 493),
            (430, 474.3, 491),
            (452, 476, 492),
            (471, 480, 494),
            (488, 490, 499),
            (497, 503, 504),
        ]
        wing = [(373, 488, 488), (382, 489, 501), (389, 490, 511), (397, 511, 518), (404, 526, 526)]
        linepts = [(391, 469), (407, 474), (439, 475), (467, 479), (486, 488), (496, 497)]
        lid = [(417, 467), (437, 466), (465, 469), (486, 477)]
        rim = [(404, 527), (416, 533), (430, 535.5), (446, 536), (469, 534.6), (483, 533)]
        pupil = (466.7, 508.4, 5.2, 9.5, -0.32)
        sparkle = (470, 499.1, 5.35, 3.7, 0.18)
        ray = (441, 521.5, 4.7, 1.95, -0.29)
        corner = [(409, 531), (416, 534), (423, 535), (433, 536)]
        accent = [(380, 481, 376, 474), (405, 475, 392, 469), (413, 475, 410, 472)]
        cx, cy = 460, 516
    else:
        white = [
            (584, 504, 504),
            (586, 498, 517),
            (591, 491, 526),
            (598, 486, 531),
            (618, 482, 534.1),
            (642, 489, 536),
            (651, 489, 534),
            (661, 492, 521),
            (666, 496, 507),
            (667, 501, 501),
        ]
        iris = [
            (615.5, 513, 514),
            (617, 501, 528),
            (620, 493, 534.1),
            (629, 488, 535),
            (641, 487, 536),
            (648, 488, 535),
            (654, 489, 530),
            (661, 491, 519),
            (665, 493, 511),
            (667, 498, 498),
        ]
        lashes = [
            (575, 502, 502.3),
            (587, 491, 497),
            (601, 482, 494),
            (615, 477, 492),
            (632, 476, 491),
            (646, 477, 492),
            (660, 479, 494),
            (674, 483, 500),
            (688, 487, 493),
            (701, 487, 487.1),
        ]
        wing = [(655, 528, 528), (661, 519, 523), (669, 495, 512), (675, 491, 501), (683, 490, 490)]
        linepts = [(575, 498), (591, 487), (607, 481), (628, 476), (660, 478), (678, 477)]
        lid = [(579, 476), (590, 470), (609, 466.4), (637, 467)]
        rim = [(599, 532), (613, 534), (629, 535), (645, 536.4), (651, 534), (659, 528)]
        corner = [(645, 536), (650, 535), (655, 533), (659, 530)]
        accent = [(653, 479, 660, 473), (663, 480, 667, 476), (672, 483, 681, 479)]
        pupil = (642, 508.5, 4.05, 8, -0.01 + 0.26)
        sparkle = (647.1, 497.7, 4.6, 3.65, -0.29)
        ray = (618.7, 520.9, 4.1, 2.1, -0.45)
        cx, cy = 630, 516

    def depth(u, v):
        b = 1 - ((u - cx) / (50 if r else 65)) ** 2 - ((v - cy) / 50) ** 2
        return skin(u, v) + 0.52 + 4.3 * max(0.015, b)

    def above(h):
        return lambda u, v: depth(u, v) + h

    def whitecolor(u, v, t):
        threshold = 0.477 + (0.0015 if not r else -0.0015) * (u - cx)
        return blend("#cec0d1", blend("#fff8fa", "#fffbfb", t), clamp((t - threshold) * 20 + 0.5))

    strip("Eye white • orbital dome", white, depth, whitecolor, n=34)

    def pigment(u, v, t):
        c = palette(
            [
                (0.0, "#0f0b16"),
                (0.19, "#221c2c"),
                (0.5, "#463c53"),
                (0.55, "#675570"),
                (0.75, "#ab95ac"),
                (1, "#e4cfd5"),
            ],
            t,
        )
        x = (u - pupil[0]) / (22 if r else 27) + (v - 510) * (-0.01 if r else 0.008)
        h = exp(-(x * x * 1.96 + ((v - 534) / 18) ** 2))
        c = blend(c, "#f7e2ea", 0.56 * h)
        c = blend(c, "#292432", clamp((abs(x) - 0.49) * 0.6))
        c = blend(c, "#c7abbe", 0.31 * gaussian((v - 513 + 6 * (1 - x * x)) / 2.5))
        return c

    strip("Iris • violet glass", iris, above(0.40), pigment, m=61, n=38)

    def outline(pts, radii, c, offset=1):
        wrapline("Eye • ink", pts, radii, c, above(offset))

    if r:
        outline(
            [(622, 490), (618, 499), (616, 513), (616.8, 528), (620, 534)],
            [1.1, 1.25, 1.2, 0.94, 0.4],
            "#140d1c",
        )
        outline([(667, 492), (663, 510), (656, 525), (647, 536)], [1.3, 1.3, 1, 0.32], "#150f20")
    else:
        outline([(432, 486), (433, 505), (437, 521), (447, 535.6)], [1.7, 1.4, 1.35, 0.42], "#120b17")
        outline([(489, 497), (490.5, 510), (488, 525), (483, 533)], [1.35, 1.18, 1, 0.32], "#24101c")
    x, y, w, h, a = pupil
    spot("Pupil", x, y, w, h, above(1.17), "#302538", a)
    spot("Pupil • half shade", x + 0.65, y + 3.8, w * 0.82, h * 0.53, above(1.43), "#56435b", a)
    outline(rim, [0.08, 0.42, 0.68, 0.79, 0.62, 0.12], "#9d4a49")
    outline(lid, [0.09, 1.25, 1.45, 0.06] if not r else [0.2, 1.65, 1.02, 0.04], "#cf8b82")
    outline([(u, v - 1.3) for u, v in lid], [0.02, 0.71, 0.91, 0.02], "#f8c7bc")
    for i, (u, v) in enumerate(corner):
        dx, dy = ((3.7 if r else -3.85), 2.2 + 1.3 * (i % 2))
        outline([(u, v), (u + dx * 0.6, v + dy * 0.54), (u + dx, v + dy)], [1, 0.71, 0.06], "#8d433c")

    # The outer lashes curl off the lid in front of the two temple locks.
    def lash(h):
        def z(u, v):
            base = depth(u, v)
            t = clamp((u - 633) / 25 if r else (404 - u) / 25)
            tip = 146 - (u - 660) * 0.50 if r else 168 + (u - 382) * 0.14
            return base + max(0.0, tip - base) * t * t * (3 - 2 * t) * clamp((511 - v) / 17) + h

        return z

    def trace(pts, radii, c, h):
        wrapline("Lash • wing", pts, radii, c, lash(h))

    def dark(u, v, t):
        k = (u - cx) / 62
        c = blend("#0b0710", "#250a0e", min(1, abs(k) ** 3))
        return blend(
            c, "#43364b", 0.92 * gaussian((t - 0.5) / 0.24) * gaussian((u - cx + (-1 if r else -17)) / 24)
        )

    strip("Wing • umber", wing, lash(1.75), "#39111a")
    strip("Eyelid • sable", lashes, lash(2.1), dark, n=17)
    trace([(u, w) for u, _, w in wing], [0.1, 1.25, 1.1, 0.85, 0.1], "#2a0c12", 2.3)
    trace([(u, w) for u, _, w in lashes], [0.1] + [1.37] * (len(lashes) - 2) + [0.1], "#0c0711", 2.6)
    trace(linepts, [0.04, 1.18, 1.55, 1.29, 1.04, 0.04], "#5e2120", 2.25)
    trace([(u, v) for u, v, _ in lashes], [0.02] + [1.2] * (len(lashes) - 2) + [0.05], "#140b15", 2.5)
    for u, v, x1, y1 in accent:
        trace([(u, v + 1), (x1, y1)], [2.34, 0.03], "#110915", 2.6)
    x, y, w, h, a = sparkle
    spot("Glint • moon", x, y, w, h, above(3.7), "#ffffff", a)
    spot("Glint • pin", x - 1.1, y + 5.8, 1.05, 1.44, above(3.25), "#ffffff")
    x, y, w, h, a = ray
    spot("Glint • lower", x, y, w, h, above(2.5), "#fffaff", a)


def build():
    head()
    section("01b | Expression")
    use("GLM • Head")
    markings()
    for i in [0, 1]:
        section("01c | Eyes · " + ("Far" if i else "Near"))
        use("GLM • Head")
        eye(i)
