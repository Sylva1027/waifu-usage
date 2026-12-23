"""Hand-modelled bodice, lace sleeves and open book for the GLM reading study.
Points use lateral distance, height down the drawing, and forward depth.
"""

from math import cos, pi, sin, sqrt, tau

import numpy as np
import studio
from studio import blend, cat, clamp, local, quads

ink = "#160f20"
white = "#fff9ff"
ivory = ["#59495f", "#9586a1", "#c7b7cc", "#e1d4e5", "#faeff9", "#fffaff"]
silk = ["#080612", "#120e1b", "#231b2d", "#382c42", "#524362", "#70617d"]
blue = ["#0e102c", "#171f48", "#2a3676", "#364d96", "#5672b0", "#a0bdf2"]
peach = ["#9b4544", "#ce7466", "#f19f91", "#ffd1bf", "#ffe6db", "#fff4f2"]
silver = ["#2c2038", "#756783", "#bca7bc", "#e3dbe8", "#fff9fe", "#ffffff"]


def pt(x, y, d):
    return np.array([x, y, d], float)


X, Y, P = np.eye(3)


def norm(v):
    return v / np.linalg.norm(v)


def band(pal, s):
    t = min(4.999, max(0, s * 5))
    k = int(t)
    return blend(pal[k], pal[k + 1], t - k)


def world(p):
    x, y, d = p
    return np.array([x, -d, 400 - y]) * 0.01


def surface(name, verts, faces, colors, edge=ink, threshold=0.23, smooth=True):
    return studio.model(
        name, [local(*p) for p in verts], faces, colors, smooth=smooth, ink=threshold, edge=edge
    )


def line(name, pts, r=1.25, color=ink):
    return studio.stroke(name, [local(*p) for p in pts], r, color)


def grid(name, fn, n=24, m=56, closed=True, edge=ink, threshold=0.22, caps=False):
    verts = []
    colors = []
    for i in range(n + 1):
        for j in range(m):
            a = j / m if closed else j / (m - 1)
            p, c = fn(i / n, a)
            verts.append(p)
            colors.append(c)
    faces = quads(n + 1, m, closed)
    if caps:
        faces.extend([tuple(reversed(range(m))), tuple(range(n * m, (n + 1) * m))])
    return surface(name, verts, faces, colors, edge, threshold)


def light(u, v, d):
    return clamp(0.51 - 0.15 * u - 0.25 * v + 0.31 * d)


def egg(name, c, r, pal, ex=X, ey=Y, ez=P, edge=ink, threshold=0.23):
    def spot(t, a):
        b = (t - 0.5) * 3.139
        u, v, d = sin(tau * a) * cos(b), sin(b), cos(tau * a) * cos(b)
        p = c + r[0] * u * ex + r[1] * v * ey + r[2] * d * ez
        brightness = light(u, v, d)
        return p, band(pal, brightness) if not isinstance(pal, str) else pal

    return grid(name, spot, 18, 32, edge=edge, threshold=threshold)


def garment(name, rows, pal, pleats=0, depth=0, phase=0, threshold=0.24, edge=ink, fold=False):
    # A loft of horizontal, oval sections. Alternate broad planes and crisp crease shadows.
    def drape(t, a):
        x, y, d, w, r = cat(rows, t)
        b = tau * a
        f = b * pleats + phase + 0.90 * sin(t * 4 + phase)
        variation = sin(f) + 0.19 * sin(2 * f)
        sculpt = depth * variation * (0.58 + 0.42 * sin(pi * t))
        u = sin(b)
        z = cos(b)
        point = pt(x + (w + sculpt) * u, y, d + (r + sculpt) * z)
        shade = light(u, 0, z) - 0.14 - 0.07 * cos(t * 2 * pi)
        if pleats:
            shade += 0.085 * sin(f) + 0.085 * cos(f) - 0.17 * clamp((-cos(f) - 0.66) * 8)
        if fold:
            crease = sin(b * 5 + t * 10 + 3 * sin(5 * t)) + sin(3 * b - t * 9)
            shade += 0.11 * clamp(crease * 7) + 0.07 * sin(2 * t * pi)
            shade -= 0.30 * clamp((-crease - 0.24) * 4) * sin(t * pi) ** 0.6
            shade += 0.095 * clamp((crease - 1.43) * 5)
        return point, band(pal, shade)

    return grid(name, drape, 45, 96 if pleats else 56, edge=edge, threshold=threshold, caps=True)


def frill(name, c, ex, ez, axis, r, h, pal=ivory, count=13, amp=5):
    def at(t, a):
        k = a * tau
        b = count * k + 0.28 * sin(k * 5) - 0.4 * t
        z = sin(b)
        brightness = 0.5 - 0.5 * cos(b)
        radius = r + (h * 0.31 + amp * z) * t + amp * 0.48 * z
        q = axis * (h * t * (0.83 + 0.21 * brightness) + 0.9 * cos(k * 5))
        loc = c + q + radius * (ex * sin(k) + ez * cos(k))
        shade = 0.52 + 0.26 * cos(k) - 0.14 * sin(k) + 0.14 * t + 0.08 * sin(b) + 0.19 * cos(b + 0.45)
        shade -= 0.29 * clamp((-cos(b) - 0.48) * 6) * (1 - 0.4 * t)
        shade += 0.16 * clamp((t - 0.91) * 35)
        return loc, band(pal, shade)

    grid(name, at, 16, count * 15, threshold=0.10)
    line(name + " · hem", [at(1, i / (count * 11))[0] for i in range(count * 11 + 1)], 1.12, "#39273d")


def plate(name, at, w, h, z, color, bevel=1.8):
    # Rounded rectangles with a real edge.
    from math import cos, pi, sin

    ring = []
    for i in range(4):
        for j in range(7):
            t = (i + j / 6) * pi / 2
            x = (w / 2 - bevel) * (1 if i in (0, 3) else -1) + bevel * cos(t)
            y = (h / 2 - bevel) * (1 if i < 2 else -1) + bevel * sin(t)
            ring.append((x, y))
    n = len(ring)
    verts = [at(x, y, k) for k in (-z, 0) for x, y in ring]
    return surface(
        name,
        verts,
        quads(2, n, True) + [tuple(range(n, 2 * n)), tuple(reversed(range(n)))],
        [blend(color, ink, 0.41)] * n + [color] * n,
        threshold=0.0,
        smooth=False,
    )


def square(at, r, depth=0, color="#eadbe8", weight=1):
    seq = [(-r, -r), (r, -r), (r, r), (-r, r), (-r, -r)]
    for a, b in zip(seq, seq[1:]):
        line("Filigree", [at(x, y, depth) for x, y in (a, b)], weight, color)


def enamel(name, c, r, ex=X, ey=Y, ez=P, show=True):
    def at(x, y, z):
        return c + ex * x + ey * y + ez * z

    plate(name, at, r * 2.2, r * 2.2, r * 0.32, ink, 2)
    square(at, r * 0.88, 0.33, "#baa5bd", max(0.8, 0.057 * r))
    square(at, r * 0.79, 0.55, white, max(0.41, 0.026 * r))
    if show:
        points = [
            (-0.56, -0.52),
            (0.52, -0.52),
            (0.55, -0.42),
            (-0.11, 0.28),
            (0.51, 0.28),
            (0.59, 0.54),
            (-0.53, 0.54),
            (-0.56, 0.39),
            (0.07, -0.28),
            (-0.48, -0.28),
        ]
        surface(
            name + " · raised Z",
            [at(x * r, y * r, 1.15) for x, y in points],
            [tuple(range(len(points)))],
            white,
            threshold=0,
            smooth=False,
        )


def bow(c, size):
    def at(s, t, a):
        b = a * tau
        k = size
        x = (12 + 64 * t - 8 * t * t * cos(b) ** 2) * s
        y = -(t * 13) + sin(b) * (15 + 13 * t + 5 * t * t)
        z = cos(b) * (6 + 8 * sin(t * pi) ** 0.7 + 7 * t) + 4 * sin(t * 5)
        p = c + k * pt(x, y, z)
        brightness = (
            0.32 + 0.24 * cos(b) - 0.12 * sin(b) + 0.14 * sin(5 * b - t * 1.5) - 0.17 * t + 0.12 * cos(t * 9)
        )
        if abs(sin(b) + 0.21 - t * 0.06) < 0.1:
            color = band(blue, brightness + 0.25)
        else:
            color = band(silk, brightness)
        return p, color

    for s in [-1, 1]:
        grid("Moire · double loop", lambda t, a: at(s, t, a), 25, 104, caps=True, threshold=0.33)
        line("Moire · piping", [at(s, 1, a / 72)[0] for a in range(73)], size * 1.9)
        for j in [-1, 1]:
            line("Moire · pleat", [at(s, t / 24, 0.04 * j)[0] + P for t in range(23)], 1, "#121020")
        corner = [
            c + size * pt(s * x, y, d)
            for x, y, d in [(0, 12, -1), (32, 5, -6), (60, 54, 5), (40, 46, 8), (29, 58, 8)]
        ]
        surface("Moire · tail", corner, [tuple(range(5))], ["#241d30", "#46374d", ink, "#382c48", "#170d1a"])
        line("Moire · cut", corner + [corner[0]], 1.4)
    enamel("Locket", c + P * size * 21, 18.4 * size, norm(X - 0.50 * Y), norm(0.5 * X + Y))


def gem(c, r):
    seq = [pt(0, -1, 0), pt(0.88, 0, 0), pt(0, 1, 0), pt(-0.88, 0, 0)]
    line("Setting", [c + r * s for s in seq + [seq[0]]], 3.6, ink)
    line("Setting", [c + r * s + P * 2 for s in seq + [seq[0]]], 2.2, "#eedfed")
    for j, clr in enumerate(["#191e60", "#84b7ff", "#455fce", "#2b3175"]):
        surface(
            "Sapphire", [c + r * t for t in [seq[j], seq[(j + 1) % 4], pt(0.16, 0.18, 0.62)]], [(0, 1, 2)], clr
        )
    line("Spark", [c + pt(-0.42 * r, 0, 0.36 * r), c + pt(0.03 * r, 0, r)], [0.1, 1.6], white)


def bodice():
    garment(
        "Neck · nape",
        [
            (0, 545, 23, 32, 34),
            (0, 590, 22, 44, 41),
            (0, 641, 19, 38, 39),
            (0, 674, 17, 40, 43),
            (0, 700, 14, 65, 56),
        ],
        ["#97474f", "#c57776", "#e99e95", "#f5b5a9", "#ffd4c7", "#ffe1d8"],
        edge="#7a3a46",
        threshold=0.12,
    )
    garment(
        "Bodice · twilight",
        [
            (0, 659, 17, 47, 41),
            (0, 685, 14, 105, 60),
            (0, 710, 11, 128, 70),
            (0, 769, 8, 124, 78),
            (0, 852, 9, 103, 69),
            (0, 922, 6, 99, 60),
            (0, 1015, 4, 151, 82),
            (0, 1110, 2, 210, 130),
        ],
        silk,
        10,
        3,
    )
    garment(
        "Collar · gathered band",
        [(0, 636, 20, 60, 58), (0, 653, 21, 60, 56), (0, 690, 20, 79, 64)],
        ivory,
        14,
        3,
    )
    frill("Collar · lace", pt(0, 674, 23), X, P, -Y, 56, 43, count=14, amp=7)
    for s in [-1, 1]:
        frill("Yoke · eyelet lace", pt(s * 91, 691, 10), X, P, Y, 40, 69, count=12, amp=8)
        line(
            "Princess seam",
            [pt(s * 86, 726, 69), pt(s * 67, 794, 81), pt(s * 54, 895, 72), pt(s * 82, 985, 76)],
            2,
            "#b9acc3",
        )
        line(
            "Princess seam",
            [pt(s * 79, 726, 69), pt(s * 62, 794, 83), pt(s * 49, 895, 72), pt(s * 77, 985, 77)],
            0.9,
            "#faf0ff",
        )
    for v in [770, 803, 836, 869, 902]:
        egg("Pearl snap", pt(0, v, 92), [5, 5, 4], silver)
    bow(pt(0, 685, 108), 1.17)
    garment(
        "Peplum · ink",
        [(0, 910, 7, 99, 64), (0, 941, 9, 127, 79), (0, 1010, 9, 187, 117), (0, 1110, 6, 243, 159)],
        silk,
        14,
        6,
    )
    garment(
        "Belt · velvet",
        [(0, 883, 9, 112, 75), (0, 894, 10, 115, 78), (0, 918, 10, 115, 78), (0, 931, 9, 119, 74)],
        silk,
        0,
    )
    for t in range(21):
        a = t / 20
        c = pt(-99 + 150 * a, 923 + 29 * sin(pi * a), 104 + 13 * sin(pi * a))
        line(
            "Belt · linked silver",
            [c + pt(5 * cos(tau * i / 16), 3.5 * sin(tau * i / 16), 2 * sin(tau * i / 16)) for i in range(17)],
            1.26,
            "#f4dfed",
        )
    bow(pt(85, 927, 88), 0.83)
    gem(pt(42, 929, 136), 17)
    line("Tassel", [pt(42, 943, 135), pt(44, 972, 132), pt(64, 1034, 132)], 3.5, ink)
    gem(pt(44, 970, 139), 10)


def sleeve(s):
    v = s * 134
    garment(
        "Blouse · cap sleeve",
        [
            (v * 0.79, 679, 7, 14, 17),
            (v * 0.93, 687, 23, 48, 46),
            (v, 723, 18, 64, 63),
            (v * 1.08, 762, 22, 57, 56),
            (v * 1.1, 795, 31, 44, 45),
        ],
        ivory,
        7,
        2.8,
        s,
        fold=True,
    )
    garment(
        "Velvet · armlet",
        [
            (v * 1.06, 748, 19, 56, 59),
            (v * 1.10, 755, 22, 60, 60),
            (v * 1.14, 784, 30, 56, 56),
            (v * 1.11, 790, 31, 46, 48),
        ],
        silk,
        8,
        1,
        s,
    )
    frill("Velvet · scallop", pt(s * 148, 777, 30), X, P, Y, 52, 19, silk, 12, 3)
    line(
        "Blue seam",
        [pt(s * 146 + 58 * sin(a * 0.1), 769, 22 + 57 * cos(a * 0.1)) for a in range(64)],
        2,
        blue[3],
    )
    if s > 0:
        enamel(
            "Order of sleep",
            pt(s * 151, 723, 91),
            17,
            norm(X - s * Y * 0.45 - s * P * 0.38),
            norm(Y + s * X * 0.45),
            norm(s * 0.38 * X + P),
        )
    # Forearm, angled from the elbow to the underside of the book.
    knots = [
        (s * 147, 777, 27, 39, 41),
        (s * 169, 820, 40, 61, 60),
        (s * 176, 843, 72, 64, 62),
        (s * 178, 848, 98, 59, 58),
        (s * 172, 850, 121, 46, 45),
        (s * 162, 852, 137, 38, 38),
    ]

    def fold(t, a):
        x, y, d, w, r = cat(knots, t)
        b = tau * a
        f = 7 * b + 1.5 * sin(t * 6.1) + 0.74 * sin(10 * t + 1.7 * s)
        wrinkle = (0.1 + 0.9 * sin(pi * t)) * sin(f)
        u, h = sin(b), cos(b)
        q = pt(x + (w + 3 * wrinkle) * u, y + (r + 4 * wrinkle) * h, d - 10 * (1 - t) * h + u * t * 19 * s)
        crease = cos(f) + 0.24 * sin(b * 12 + 0.08 * y)
        brightness = (
            0.67
            - 0.23 * h
            - 0.12 * u
            + 0.22 * t
            + 0.08 * crease
            - 0.27 * clamp((0.13 - crease) * 9) * clamp(t * 2.5)
        )
        brightness += 0.13 * clamp((sin(f) + 0.5 * cos(b * 4 - 6 * t) - 0.66) * 9)
        brightness -= 0.15 * clamp((t - 0.69) * 8)
        return q, band(ivory, brightness)

    grid("Blouse · balloon", fold, 60, 112, threshold=0.19, caps=True)
    c = pt(s * 165, 855, 134)
    ex = norm(X + s * P * 0.97)
    axis = norm(P - s * X * 0.97)
    frill("Cuff · gathered silk", c - 13 * axis, ex, Y, axis, 42, 16, silk, 9, 3)
    frill("Cuff · pearl", c, ex, Y, axis, 31, 23, ivory, 9, 5)
    frill("Cuff · lace", c + 14 * axis, ex, Y, axis, 27, 18, ivory, 8, 4)
    egg("Cuff · pearl button", c + s * 42 * ex + axis * 14, [6, 7, 6], silver)


def volume():
    # The two covers meet at a rounded spine. The same orthonormal frame
    # locates page edges, inlay, thumb pads and fingers on each board.
    top = pt(0, 752, 310)
    down = norm(Y - 0.64 * P)
    front = norm(0.64 * Y + P)
    height = 201
    width = 169
    for s in (-1, 1):
        across = norm(s * X - 0.40 * front)
        out = norm(front + 0.40 * s * X)

        def at(x, y, z):
            return top + x * across + y * down + z * out

        def edge(y, x=0):
            return [at(x, y, 1), at(width - x, y, 1)]

        def spaced(x, y, z):
            return at(x + width / 2, y + height / 2, z)

        plate(
            "Cloth · back board", lambda x, y, z: spaced(x, y, z - 24), width + 3, height + 1, 4, "#211c29", 3
        )
        plate("Parchment · block", lambda x, y, z: spaced(x, y, z - 6), width - 6, height - 7, 19, "#ffefe3", 2)
        for j in range(7):
            depth = -7 - 2.65 * j
            line(
                "Paper · fore-edge",
                [at(width - 2, y, depth) for y in [4, height - 4]],
                0.64,
                "#c8abb2" if j % 2 else "#ecd9df",
            )
            line("Paper · head", [at(x, 3, depth) for x in [3, width - 3]], 0.61, "#c8abb2")

        def leaves(t, a):
            u = a * width
            v = t * (height - 9)
            h = sin(a * pi) ** 0.65
            p = at(u, v + 4 - 7 * h, -25 - 13 * h - 2 * sin(t * 5) * h)
            return p, blend("#c5a9b5", "#fff4e9", clamp(h * 3))

        grid("Paper · arch", leaves, 8, 56, False, threshold=0.025)
        line("Paper · edge", [leaves(0, i / 55)[0] for i in range(56)], 1, "#8d7287")
        plate("Morocco · binding", spaced, width + 3, height + 4, 6, "#0f0c18", 3)

        def cover(t, a):
            return at(1 + a * (width - 1), t * height, 1), band(
                silk, 0.31 + 0.21 * (1 - t) + 0.097 * cos(a * 7.1) + 0.10 * sin((t + a) * 5)
            )

        grid("Morocco · grain", cover, 22, 44, False, threshold=0)
        for x in (6, 12):
            for y in (x, height - x):
                line(
                    "Silver · rule",
                    [at(u, y, 2.3) for u in (x, width - x)],
                    0.95 if x == 12 else 0.50,
                    "#dbcad9",
                )
            for u in (x, width - x):
                line(
                    "Silver · rule",
                    [at(u, y, 2.3) for y in (x, height - x)],
                    0.95 if x == 12 else 0.50,
                    "#dbcad9",
                )
        for i in (1, -1):
            for j in (1, -1):

                def corner(x, y):
                    return at(x if i == 1 else width - x, y if j == 1 else height - y, 2.3)

                line(
                    "Silver · corner",
                    [corner(x, y) for x, y in [(8, 26), (29, 17), (17, 29), (26, 8)]],
                    0.86,
                    "#ffeefb",
                )
                line("Silver · serif", [corner(22, 22), corner(32, 32)], [1.6, 0.1], white)
        if s > 0:
            enamel("Monograph", at(88, 80, 4), 23, across, down, out)
            for v, w in [(115, 51), (121, 34)]:
                line("Letterpress", [at(88 + x, v, 2.4) for x in (-w / 2, w / 2)], 0.89, "#c8bbcb")
        else:
            c = at(84, 80, 3)
            for size in [32, 27]:

                def fancy(a):
                    return c + across * sin(a) * size + down * cos(a) * size

                line("Lunar · orbit", [fancy(tau * i / 66) for i in range(67)], 0.61, "#aa98a9")
            line(
                "Lunar · eye",
                [at(x, y, 3) for x, y in [(64, 74), (72, 80), (83, 83), (95, 81), (104, 75)]],
                1.85,
                "#f2e3ee",
            )
            for x, y in [(70, 79), (80, 83), (90, 83), (99, 79)]:
                line("Lunar · lash", [at(x, y, 3), at(x + (x - 83) * 0.21, y + 6, 3)], [1.42, 0.58], "#f8e4ef")
        palm = at(173, 153, -8)
        egg("Hand · palm", palm, (27, 33, 24), peach, across, down, out, "#843949", 0.21)
        egg(
            "Hand · thumb",
            at(153, 138, -25),
            (13, 25, 11),
            peach,
            norm(across - 0.55 * down),
            norm(0.55 * across + down),
            out,
            "#8f3f40",
            0.21,
        )
        # Four rounded fingertips curl from the fore-edge over the cover.
        for i, (y, w) in enumerate([(132, 36), (146, 45), (160, 40), (173, 31)]):

            def finger(t, a):
                k = t * pi * 0.5
                cx = 181 - w * (1 - cos(k))
                cy = y - 5 * sin(k) + 2 * t * t
                cz = -1 + 11 * sin(k) + 3 * sin(2 * k)
                r = (10.35 - i * 0.54) * min(1, sqrt(max(0.0001, (1 - t) * 3.95)))
                u, h = sin(a * tau), cos(a * tau)
                p = at(cx + r * h * cos(k), cy + r * u, cz + r * h * sin(k))
                shade = 0.73 - 0.12 * u + 0.16 * h + 0.03 * sin(k * 5) - 0.23 * clamp((t - 0.90) * 6)
                return p, band(peach, shade)

            grid("Hand · curled finger", finger, 21, 26, threshold=0.29, edge="#8b3832", caps=True)
            line(
                "Finger · fold",
                [at(x, y + 4, z) for x, z in [(177, 11), (171, 17), (163, 18)]],
                [0.15, 0.79, 0.05],
                "#c5645b",
            )
    # A rounded back and two silver bosses.
    egg("Spine", top + down * height / 2 - front * 3, (11, height * 0.516, 10), silk, X, down, front)
    for y in [14, 23, 171, 181]:
        line(
            "Spine · tooling",
            [
                top + X * 10 * sin(a / 14 - 1.5) + down * y + front * (10 * cos(a / 14 - 1.5) - 2.6)
                for a in range(43)
            ],
            1,
            "#cebdcc",
        )
    line(
        "Bookmark",
        [top + down * 200 - front * 14, pt(-2, 936, 183), pt(8, 965, 184), pt(5, 991, 183)],
        [4, 4, 3.6, 3.7],
        blue[3],
    )
    gem(pt(5, 984, 189), 7.8)


def build(chest, book):
    studio.section("12 | Velvet, brocade & lace")
    studio.use(chest.name)
    bodice()
    for s in (-1, 1):
        sleeve(s)
    studio.section("13 | Book and hands")
    studio.use(book.name)
    volume()
