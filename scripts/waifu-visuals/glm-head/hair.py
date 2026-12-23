"""Sculpted hair. A lock is a series of sections, each specified with the
two endpoints and the depth of its convex ridge. The back is fully modeled.
Colors are brush ramps across and along the lock, fixed to the surface."""

from math import cos, pi, sin, sqrt

from face import gaussian, skin
from studio import (
    blend,
    cat,
    clamp,
    interpolate,
    local,
    model,
    palette,
    quads,
    section,
    stroke,
    use,
)

locks = []


def wave(p):
    a = p % 1
    return 1 - abs(2 * a - 1)


def haircolor(x, v, w, z, t, kind, seed):
    side = 1 - z
    if kind in ["blue", "lining"]:
        c = palette(
            [(0, "#100d20"), (0.44, "#14142b"), (0.65, "#212951"), (0.84, "#3d508b"), (1.0, "#27315c")], t
        )
        c = blend(c, "#6e74ae", 0.24 * gaussian((t - 0.61 + 0.05 * w) / 0.086))
        return blend(c, "#09081b", clamp(side) * 0.97)
    if kind == "back":
        c = palette(
            [(0, "#242031"), (0.33, "#362e44"), (0.57, "#211b2f"), (0.78, "#2a2336"), (1, "#26305b")], t
        )
    elif kind == "fringe":
        c = palette(
            [
                (240, "#151221"),
                (297, "#221a2a"),
                (342, "#312736"),
                (385, "#261f2d"),
                (405, "#2c222f"),
                (460, "#594047"),
                (490, "#886669"),
            ],
            v,
        )
    elif kind == "cheek":
        c = palette(
            [
                (260, "#17121f"),
                (355, "#2c2535"),
                (438, "#28202f"),
                (470, "#3b2b36"),
                (513, "#53424e"),
                (573, "#594453"),
            ],
            v,
        )
    else:
        c = palette(
            [
                (215, "#211b2c"),
                (300, "#221b29"),
                (370, "#332c41"),
                (470, "#292236"),
                (548, "#252031"),
                (630, "#292239"),
                (845, "#171327"),
            ],
            v,
        )
    # Painted angular band of violet sheen, broken up by narrow streaks.
    ph = 0.22 * seed
    cover = 1.0 if kind != "back" else 0.70
    if kind in ("fringe", "cheek", "mane", "rim", "back"):
        phase = (x - 507) / 83 if kind != "back" else seed * 0.636 + w * 0.7
        centre = 352 + 10 * sin(phase * 2.9 + 0.6) + 5 * cos(phase * 5) + 3 * sin(ph)
        at = v - centre
        band = 12 + 3 * cos(seed) + 5 * sin(phase * 4)
        tooth = 7 * wave(0.039 * x + 0.008 * v + ph) + 3 * wave(0.083 * x - 0.009 * v) - 5
        active = clamp((band - abs(at + tooth * 1.4)) / 1.7) * (0.35 if w < -0.52 or 0.50 < w < 0.65 else 1.0)
        c = blend(c, "#866b89", (0.46 * active + 0.065 * gaussian(at / 18)) * cover * clamp(z * 1.6))
        if kind != "fringe":
            c = blend(c, "#665471", 0.22 * gaussian((v - 520 + 31 * w + 8 * seed) / 51))
    c = blend(c, "#171223", clamp(0.68 * side))
    c = blend(c, "#100c16", 0.36 * clamp((0.35 - z) * 2.2))
    if w < -0.42:
        c = blend(
            c,
            "#9083ab",
            (0.11 if kind == "fringe" else 0.21) * gaussian((w + 0.72 + 0.08 * sin(7 * t + ph)) / 0.09),
        )
    if kind in ("fringe", "mane", "cheek", "back", "rim"):
        shadow = clamp((abs(w + 0.062 * sin(t * 6.2 + seed)) - 0.66) * 12)
        c = blend(c, "#110d1b", shadow * (0.39 if kind not in ("cheek", "fringe") else 0.21))
        c = blend(c, "#100a1a", clamp((0.21 - z) * 7) * 0.78 if z > -0.26 else 0.41)
        c = blend(
            c,
            "#c3a8bf",
            0.11 * clamp((1 - abs(w + 0.47 + 0.1 * sin(t * 4 + seed)) * 43)) * gaussian((t - 0.67) / 0.28),
        )
    if kind == "rim":
        c = blend(
            c, "#afa1d8", clamp((-0.35 - w) * 2) * (0.7 if z > 0.5 else 0.30) * (0.82 + 0.14 * sin(11 * t + ph))
        )
        c = blend(c, "#53496d", clamp(-w) * 0.19)
    if kind in ("fringe", "cheek", "mane") and 302 < x < 709:
        seam = (
            326 - 31 * gaussian((x - 525) / 65) + 17 * gaussian((x - 662) / 54) + 11 * gaussian((x - 395) / 38)
        )
        c = blend(c, "#130e19", 0.62 * clamp(0.48 + (seam + 10 - v) * 0.2))
    if kind == "back" and t > 0.73:
        c = blend(c, "#424d87", 0.39 * clamp((t - 0.73) * 5))
    return c


def lock(name, rows, kind="mane", outline=1.25, seed=None, edge=0, ink=0.11):
    # v, left u, right u, left depth, right depth, ridge, [tip slant]
    seed = len(locks) if seed is None else seed
    rows = [tuple(p) if len(p) == 7 else (*p, 0) for p in rows]
    n = max(32, len(rows) * 9)
    M = 40 if kind != "back" else 28
    if kind in ("fringe", "cheek"):
        n = max(143, n)

    def clearance(u, v, d):
        # Bend the far temple behind the pendant ribbons.
        taper = clamp((u - 669) / 69) * clamp((v - 341) / 80) * clamp((743 - v) / 101)
        return d - 57 * taper * clamp((d + 79) / 94)

    pts = []
    colors = []
    edges = [[], []]
    samples = []
    for j in range(n + 1):
        t = j / n
        v, a, b, left_z, r, h, k = cat(rows, t)
        b = max(a + 0.14, b)
        h = max(0.12, h)
        samples.append((v, a, b, left_z, r, h, k))
        for i in range(M):
            q0 = pi * i / (M / 2) - pi * 0.5
            w = sin(q0)
            z = cos(q0)
            f = 0.5 + 0.5 * w
            d = left_z + (r - left_z) * f + h * z
            u = a + f * (b - a)
            y = v + k * w
            pts.append((u, y, clearance(u, y, d)))
            colors.append(haircolor(u, y, w, z, t, kind, seed))
        for ix, w0 in enumerate([-0.981, 0.981]):
            f0 = 0.5 + 0.5 * w0
            u = a + f0 * (b - a)
            y = v + k * w0
            edges[ix].append((u, y, clearance(u, y, left_z + (r - left_z) * f0 + 0.199 * h)))
    faces = quads(n + 1, M, True)
    faces.extend([tuple(range(M - 1, -1, -1)), tuple(range(M * n, M * (n + 1)))])
    ob = model(name, pts, faces, colors, ink=max(ink, 0.205), edge="#130e1c")
    if outline:
        for i in (0, 1):
            if edge and edge != i + 1:
                continue
            e = edges[i][::3]
            e.append(edges[i][-1])
            stroke(
                name + " • ink",
                e,
                [outline * (0.25 + 1.08 * (sin(pi * k / (len(e) - 1))) ** 0.5) for k in range(len(e))],
                "#110b18",
            )
    locks.append(samples)
    return ob


def cap():
    # Cranial mass with a scooped face opening and a long inner curtain.
    rings = [
        (142, 0.1, 0.2, -12),
        (157, 71, 86, -14),
        (186, 133, 141, -15),
        (229, 164, 165, -15),
        (312, 193, 205, -22),
        (385, 197, 216, -25),
        (459, 195, 208, -34),
        (535, 184, 189, -41),
        (612, 174, 164, -45),
        (685, 228, 167, -45),
        (758, 220, 124, -49),
        (825, 203, 90, -58),
        (867, 166, 21, -68),
    ]
    pts = []
    colors = []
    M = 128
    N = 89
    for j in range(N):
        v = 138 + 729 * j / (N - 1)
        w, h, d = interpolate(rings, v)
        theta = clamp((v - 240) / 130) * 1.24 + 0.46 * clamp((v - 399) / 140)
        for i in range(M):
            a = theta + (2 * pi - 2 * theta) * i / (M - 1)
            x = w * sin(a)
            p = d + h * cos(a)
            pts.append(local(x, v, p))
            c = blend("#211c2d", "#191629", 0.5 + 0.43 * cos(23 * a + 0.006 * v))
            c = blend(c, "#1e2751", clamp((v - 410) / 210))
            colors.append(c)
    model("Crown • foundation", pts, quads(N, M), colors, ink=0.097)
    for j in range(15):
        # Build individual curving sections across the back. They overlap
        # slightly from crown to tip to keep the cuts readable in profile.
        a0 = (j - 7) * 0.192
        verts = []
        colors = []
        n = 59
        m = 28
        length = 628 + 58 * cos(0.9 * j) + 23 * sin(j * 1.4)
        for k in range(n + 1):
            t = k / n
            v = 139 + length * t
            rx, rz, offset = interpolate(rings, v)
            a = (
                a0
                + 0.12 * sin(6 * t + j * 0.19) * t
                + 0.081 * sin(11 * t + j * 0.38) * t * t
                + 0.04 * sin(j * 2.5) * t
            )
            flare = clamp((t - 0.52) / 0.48) ** 2 * (56 + 43 * sin(j)) + 0.5
            tip = clamp((1 - t) * 4)
            rw = (0.149 + 0.024 * sin(j * 0.89)) * sqrt(tip)
            for i in range(m):
                theta = 2 * pi * i / m
                z = cos(theta)
                phi = a + rw * sin(theta)
                h = (13 + 22 * z + 7 * sin(j * 4)) * min(1, t * 9) * tip
                x = (rx + h + flare) * sin(phi)
                p = offset - (rz + h + flare) * cos(phi)
                verts.append(local(x, v, p))
                c = haircolor(x, v, sin(theta), z, t, "back", j + 40)
                if t < 0.37:
                    c = blend(c, "#756588", (0.11 + 0.13 * max(0, z)) * clamp((0.37 - t) * 3))
                colors.append(c)
        model("Mantle %02d" % (j + 1), verts, quads(n + 1, m, True, True), colors, ink=0.255, edge="#0f0b1b")


def veil():
    # An inner wave covers the gap between the fringe and the nape behind
    # the bells. Its sections run along the side plane of the skull.
    rows = [
        (252, 149, -7, 20, 28),
        (331, 184, -13, 27, 51),
        (425, 198, -12, 26, 64),
        (516, 193, -18, 24, 70),
        (608, 203, -21, 23, 63),
        (664, 191, -19, 19, 41),
        (763, 197, -85, 0.16, 0.18),
    ]
    points = []
    colors = []
    n = 82
    m = 36
    for j in range(n + 1):
        v, x, z, rx, rz = cat(rows, j / n)
        for i in range(m):
            a = i * 2 * pi / m
            points.append(local(x + rx * cos(a), v, z + rz * sin(a)))
            c = blend("#131025", "#362c42", clamp(0.85 * cos(a)) ** 3)
            colors.append(blend(c, "#1d244b", clamp((v - 475) / 226)))
    model("Mantle • temple lining", points, quads(n + 1, m, True), colors, ink=0.15)


def skirts():
    for i, side in enumerate([-1, 1]):
        for step in range(6):
            s = step / 5
            xx = 487 + side * (15 + s * 197)
            end = xx + side * (48 + 58 * s)
            shade = -161 + 117 * s * s
            lock(
                "Indigo • %d %d" % (i, step),
                [
                    (523, xx - 22, xx + 29, shade - 14, shade - 14, 9),
                    (567, xx - 33, xx + 35, shade + 24, shade + 24, 16),
                    (622, xx - 47, xx + 38, shade + 46, shade + 46, 23),
                    (710, xx - 53 + (end - xx) * 0.41, xx + 56 + (end - xx) * 0.42, shade + 41, shade + 45, 37),
                    (810 + 62 * sin(3 * step), end - 29, end + 33, shade + 33, shade + 27, 22),
                    (862 + 64 * sin(3 * step), end, end + 1, shade - 6, shade - 6, 1),
                ],
                "blue",
                0.75,
            )
    # The outside silhouette opens out below the ears and curls back in.
    lock(
        "Satin • left wing",
        [
            (347, 298, 314, -45, -12, 24),
            (488, 294, 364, -14, -18, 43),
            (578, 262, 329, 0, -20, 42),
            (642, 147, 315, 5, -10, 35),
            (729, 98, 261, 10, -18, 30),
            (811, 177, 221, 12, 10, 18),
            (854, 240, 241, 1, 1, 1),
        ],
        "mane",
        1.8,
    )
    lock(
        "Satin • opposite wing",
        [
            (353, 687, 707, -45, -53, 20),
            (483, 669, 767, -37, -64, 52),
            (605, 680, 753, -32, -32, 64),
            (736, 690, 771, -16, -12, 41),
            (810, 741, 832, 0, -9, 42),
            (864, 713, 714, 15, 15, 1),
        ],
        "mane",
        1.8,
    )
    lock(
        "Flick • outer",
        [
            (523, 270, 298, 22, 22, 6),
            (597, 250, 284, 30, 40, 17),
            (644, 121, 185, 35, 37, 16),
            (683, 55, 83, 13, 24, 6),
            (722, 21, 21.2, -22, -22, 1),
        ],
        "rim",
        1,
    )
    lock(
        "Fall • left",
        [
            (386, 327, 339, 42, 51, 12),
            (492, 293, 347, 14, 41, 39),
            (585, 267, 344, 34, 67, 41),
            (668, 184, 325, 38, 57, 34),
            (747, 171, 251, 24, 38, 28),
            (815, 181, 181.2, 19, 19, 1),
        ],
        "mane",
        1.25,
    )
    lock(
        "Fall • right",
        [
            (354, 672, 700, 31, 12, 16),
            (457, 696, 761, -5, 24, 33),
            (570, 697, 775, 22, 54, 27),
            (680, 619, 713, 39, 47, 37),
            (769, 632, 711, 26, 35, 22),
            (810, 728, 728.3, 54, 54, 0.6),
        ],
        "mane",
        1.6,
    )
    lock(
        "Curl • left neck",
        [
            (434, 364, 365, 54, 55, 1),
            (541, 341, 375, 45, 66, 23),
            (612, 313, 367, 87, 74, 26),
            (645, 324, 353, 74, 61, 12),
            (665, 351, 351.4, 69, 69, 0.1),
        ],
        "mane",
        1.34,
    )
    lock(
        "Curl • right neck",
        [
            (416, 663, 694, 56, 32, 10),
            (547, 678, 748, 53, 47, 33),
            (622, 655, 721, 68, 66, 23),
            (662, 626, 681, 83, 72, 20),
            (693, 571, 571.3, 96, 96, 1),
        ],
        "mane",
        1.58,
    )
    lock(
        "Silk • outer right",
        [
            (435, 746, 764, 14, 4, 19),
            (569, 723, 751, 6, 14, 25),
            (692, 744, 752, 11, 11, 6),
            (761, 767, 770, 7, 7, 3),
            (809, 730, 730.3, 6, 6, 1),
        ],
        "rim",
        1.3,
    )


def temples():
    lock(
        "Underlock • near",
        [
            (228, 389, 427, 85, 131, 28),
            (323, 305, 409, 60, 117, 45),
            (452, 272, 366, 16, 65, 37),
            (535, 291, 355, 57, 82, 31),
            (582, 341, 377, 65, 68, 24),
            (612, 398, 399, 80, 80, 0.1),
        ],
        "mane",
        1.25,
    )
    lock(
        "Scythe • near",
        [
            (218, 397, 417, 81, 93, 8),
            (298, 308, 356, 82, 104, 25),
            (372, 246, 316, 34, 74, 13),
            (451, 208, 218, 13, 42, 7),
            (487, 218, 225, 14, 27, 6),
            (519, 257, 257.3, 37, 37, 0.2),
        ],
        "rim",
        1.6,
    )
    lock(
        "Loose line • near",
        [
            (345, 266, 279, 66, 46, 3),
            (415, 216, 222, 28, 35, 2),
            (479, 200, 207, 29, 32, 4),
            (520, 210, 213, 8, 17, 3),
            (540, 228, 228.4, 5, 5, 0.1),
        ],
        "mane",
        0.9,
    )
    lock(
        "Left • outer",
        [
            (206, 395, 421, 72, 115, 14),
            (272, 332, 413, 71, 150, 51),
            (356, 270, 368, 43, 128, 49),
            (433, 261, 327, 42, 103, 47),
            (514, 253, 296, 42, 102, 35),
            (559, 260, 287, 49, 72, 16),
            (602, 285, 285.4, 64, 64, 0.2),
        ],
        "rim",
        1.4,
    )
    lock(
        "Left • middle",
        [
            (234, 395, 424, 109, 134, 25),
            (340, 292, 381, 74, 143, 49),
            (446, 274, 338, 51, 140, 38),
            (519, 286, 336, 57, 105, 38),
            (556, 308, 342, 77, 115, 23),
            (578, 364, 364.5, 121, 121, 0.4),
        ],
        "mane",
        1.6,
    )
    lock(
        "Left • tuck",
        [
            (208, 426, 463, 125, 134, 26),
            (307, 334, 419, 115, 169, 36),
            (395, 303, 394, 87, 143, 46),
            (487, 310, 363, 71, 115, 38),
            (547, 321, 360, 71, 91, 18),
            (568, 345, 365, 84, 95, 10),
            (584, 389, 389.2, 104, 104, 0.2),
        ],
        "mane",
        1.44,
    )
    lock(
        "Left • cheek",
        [
            (215, 471, 493, 112, 126, 9),
            (272, 402, 474, 152, 173, 35),
            (348, 354, 441, 151, 184, 34),
            (421, 333, 396, 129, 172, 28),
            (477, 334, 382, 115, 153, 22),
            (523, 348, 385, 107, 136, 19),
            (553, 385, 401, 140, 154, 12),
            (569, 420, 420.35, 161, 161, 0.2),
        ],
        "cheek",
        1.15,
    )
    lock(
        "Right • outer",
        [
            (218, 563, 595, 111, 94, 18),
            (270, 622, 704, 136, 63, 26),
            (380, 662, 760, 101, 5, 61),
            (478, 674, 783, 62, -1, 62),
            (592, 678, 769, 49, 14, 47),
            (638, 639, 725, 108, 71, 26),
            (656, 596, 596.3, 116, 116, 0.12),
        ],
        "mane",
        1.55,
    )
    lock(
        "Right • tuck",
        [
            (234, 577, 616, 131, 102, 32),
            (323, 642, 712, 142, 76, 41),
            (449, 679, 744, 102, 27, 40),
            (555, 676, 729, 76, 31, 38),
            (618, 641, 698, 90, 62, 26),
            (652, 597, 597.3, 123, 123, 0.1),
        ],
        "cheek",
        1.6,
    )
    lock(
        "Right • cheek",
        [
            (255, 598, 611, 127, 126, 9),
            (319, 590, 681, 179, 112, 34),
            (436, 638, 702, 166, 96, 42),
            (484, 674, 705, 93, 81, 19),
            (533, 657, 692, 107, 93, 22),
            (568, 644, 663, 129, 117, 16),
            (586, 616, 616.3, 146, 146, 0.12),
        ],
        "cheek",
        1.25,
    )


def fringe():
    # Lock contours overlap slightly and separate into fine wisps at eye level.
    lock(
        "Sweep • 01",
        [
            (198, 473, 493, 108, 116, 15),
            (291, 394, 511, 161, 187, 37),
            (350, 369, 461, 175, 201, 31),
            (402, 368, 425, 165, 202, 25),
            (438, 375, 393, 160, 181, 13),
            (479, 378, 380, 164, 166, 1, -2),
        ],
        "cheek",
        1,
    )
    lock(
        "Sweep • 02",
        [
            (239, 486, 493, 161, 174, 7),
            (315, 428, 482, 207, 211, 24),
            (370, 405, 455, 195, 216, 27),
            (431, 397, 426, 190, 204, 15),
            (478, 393, 401, 178, 192, 8, -2),
        ],
        "fringe",
        1.22,
    )
    lock(
        "Sweep • fine",
        [
            (295, 481, 482, 222, 222, 0.45),
            (379, 428, 450, 215, 224, 13),
            (435, 416, 424, 210, 216, 6),
            (474, 412, 412.3, 194, 194, 0.15),
        ],
        "fringe",
        0.66,
    )
    lock(
        "Far wisp",
        [
            (265, 532, 561, 194, 179, 17),
            (321, 573, 623, 213, 178, 21),
            (389, 593, 623, 197, 183, 19),
            (437, 610, 626, 187, 176, 9),
            (475, 630, 630.3, 167, 167, 0.16),
        ],
        "fringe",
        0.97,
    )
    lock(
        "Far fringe",
        [
            (213, 508, 534, 137, 139, 14),
            (309, 563, 657, 205, 146, 26),
            (378, 607, 677, 193, 127, 21),
            (429, 625, 677, 173, 125, 30),
            (481, 658, 669, 142, 132, 6, 1),
        ],
        "cheek",
        1.15,
    )
    lock(
        "Far point",
        [
            (317, 626, 639, 176, 160, 13),
            (379, 636, 682, 175, 138, 21),
            (437, 651, 686, 153, 126, 18),
            (481, 668, 673, 128, 124, 3),
        ],
        "cheek",
        0.77,
    )
    lock(
        "Bangs • left",
        [
            (196, 465, 497, 111, 120, 12),
            (283, 460, 528, 211, 214, 24),
            (370, 450, 497, 223, 225, 25),
            (431, 454, 480, 225, 226, 15),
            (467, 464, 478, 211, 224, 11),
            (482, 478, 484, 215, 218, 3, 2),
        ],
        "fringe",
        1,
    )
    lock(
        "Bangs • strand",
        [(352, 459, 464, 230, 232, 8), (433, 451, 457, 223, 228, 5), (480, 464, 464.3, 212, 212, 0.14)],
        "fringe",
        0.57,
    )
    lock(
        "Bangs • right",
        [
            (204, 482, 504, 123, 145, 16),
            (277, 510, 581, 215, 198, 24),
            (350, 534, 589, 221, 212, 23),
            (426, 550, 581, 221, 213, 17),
            (466, 560, 571, 215, 210, 7),
            (489, 562, 562.3, 209, 209, 0.12),
        ],
        "fringe",
        0.82,
    )
    lock(
        "Bangs • centre",
        [
            (189, 478, 513, 107, 111, 9),
            (284, 476, 554, 218, 218, 22),
            (364, 475, 562, 227, 220, 25),
            (436, 481, 555, 222, 219, 18),
            (473, 488, 547, 215, 213, 12),
            (489, 501, 543, 212, 211, 6, 1),
        ],
        "fringe",
        1.15,
    )
    lock(
        "Bangs • crescent",
        [
            (298, 502, 506, 232, 232, 5),
            (374, 490, 511, 241, 244, 11),
            (451, 493, 511, 228, 233, 7),
            (474, 501, 513, 223, 224, 6),
            (490, 514, 515, 217, 217, 0.12),
        ],
        "fringe",
        0.72,
    )
    lock(
        "Bangs • quill",
        [
            (311, 548, 551, 232, 231, 2),
            (407, 538, 554, 240, 231, 7),
            (458, 540, 547, 225, 225, 6),
            (490, 546, 549, 216, 216, 2),
        ],
        "fringe",
        0.85,
    )
    stroke(
        "Bangs • fine light",
        [(497, 320, 247), (502, 384, 259), (518, 432, 241), (533, 471, 228)],
        [0.08, 0.97, 0.8, 0.035],
        "#61505f",
    )


def filaments():
    # Curls on the near temple overlap the ear lobe. Root to tip lengths
    # vary to avoid regularly spaced stripes at the silhouette.
    lock(
        "Cheek • second layer",
        [
            (291, 370, 418, 112, 139, 24),
            (366, 324, 357, 117, 156, 26),
            (451, 317, 342, 117, 134, 25),
            (492, 322, 343, 125, 134, 22),
            (531, 339, 360, 129, 140, 19),
            (550, 360, 373, 145, 152, 10),
            (565, 392, 392.2, 144, 144, 0.19),
        ],
        "mane",
        1.43,
    )
    lock(
        "Loose lock • near ear",
        [
            (354, 307, 332, 94, 119, 16),
            (412, 295, 326, 91, 109, 20),
            (486, 299, 337, 98, 112, 21),
            (529, 320, 351, 99, 128, 19),
            (562, 351, 369, 120, 133, 15),
            (576, 376, 384, 133, 135, 7),
            (580, 400, 400.2, 134, 134, 0.13),
        ],
        "mane",
        1.42,
    )
    lock(
        "Loose lock • neck",
        [
            (423, 304, 322, 103, 128, 12),
            (508, 310, 341, 117, 129, 20),
            (553, 331, 359, 116, 126, 17),
            (593, 356, 378, 115, 126, 11),
            (613, 396, 396.25, 125, 125, 0.13),
        ],
        "mane",
        1.19,
    )
    lock(
        "Ringlet • tapered",
        [
            (255, 395, 407, 132, 140, 6),
            (295, 341, 373, 118, 141, 15),
            (368, 296, 317, 109, 134, 16),
            (428, 283, 303, 112, 134, 15),
            (480, 285, 310, 118, 127, 19),
            (520, 298, 319, 114, 126, 13),
            (558, 326, 332, 117, 124, 6),
            (577, 358, 358.25, 118, 118, 0.11),
        ],
        "mane",
        1.47,
    )
    lock(
        "Loose lock • rim",
        [
            (310, 328, 337, 112, 121, 5),
            (391, 268, 290, 91, 118, 14),
            (449, 255, 277, 84, 107, 15),
            (511, 262, 281, 75, 105, 14),
            (552, 276, 287, 71, 84, 6),
            (569, 299, 299.24, 83, 83, 0.11),
        ],
        "mane",
        1.12,
    )
    lock(
        "Loose lock • arc",
        [
            (321, 354, 356, 142, 146, 5),
            (415, 301, 318, 136, 133, 13),
            (469, 302, 316, 132, 147, 11),
            (538, 313, 317, 130, 138, 4),
            (566, 328, 328.3, 133, 133, 0.1),
        ],
        "mane",
        1.02,
    )
    lock(
        "Loose lock • right",
        [
            (432, 714, 724, 51, 72, 3),
            (540, 708, 745, 60, 65, 27),
            (604, 665, 718, 91, 83, 32),
            (631, 639, 695, 103, 92, 19),
            (667, 592, 592.2, 115, 115, 0.12),
        ],
        "mane",
        1.21,
    )
    lock(
        "Fringe • fine",
        [
            (308, 460, 465, 223, 231, 4),
            (383, 451, 456, 228, 239, 3),
            (446, 452, 456, 229, 233, 3),
            (475, 461, 461.2, 220, 220, 0.2),
        ],
        "fringe",
        0.6,
    )
    # A few much lighter tips on the silhouette at the nape.
    lock(
        "Loose lock • inverted",
        [
            (497, 288, 295, 33, 21, 8),
            (551, 273, 316, 61, 73, 30),
            (608, 254, 316, 76, 105, 32),
            (687, 207, 284, 75, 100, 31),
            (751, 186, 211, 65, 83, 13),
            (796, 179, 179.25, 67, 67, 0.12),
        ],
        "mane",
        1.44,
    )
    lock(
        "Loose lock • silk",
        [
            (528, 324, 346, 13, 47, 23),
            (593, 311, 342, 39, 77, 28),
            (660, 276, 321, 72, 85, 23),
            (712, 241, 256, 82, 89, 11),
            (761, 228, 228.3, 77, 77, 0.12),
        ],
        "mane",
        1,
    )
    lock(
        "Loose lock • right arc",
        [
            (483, 681, 717, 24, 43, 25),
            (577, 697, 729, 40, 32, 21),
            (634, 698, 721, 53, 49, 18),
            (706, 680, 708, 51, 61, 21),
            (770, 638, 658, 66, 70, 14),
            (790, 607, 607.2, 76, 76, 0.13),
        ],
        "mane",
        1.26,
    )
    lock(
        "Flyaway • silk",
        [
            (310, 305, 324, 29, 65, 13),
            (366, 256, 291, 5, 58, 22),
            (441, 248, 266, 4, 40, 19),
            (489, 250, 285, 6, 49, 16),
            (574, 255, 273, 17, 39, 9),
            (635, 232, 232.35, 40, 40, 0.27),
        ],
        "mane",
        1.12,
    )
    lock(
        "Curl • sky",
        [
            (448, 716, 733, -7, -4, 12),
            (574, 722, 742, 22, 7, 22),
            (685, 765, 783, 10, 11, 17),
            (778, 810, 820, 7, 7, 8),
            (844, 791, 792, 2, 2, 1),
        ],
        "rim",
        0.9,
    )


def brows():
    # A stylized exposed eyebrow, as in the drawing. It follows the
    # outer envelope of the fringe rather than a straight chord.
    def at(u, v):
        d = skin(u, v)
        for samples in locks:
            for (y, a, b, left_z, r, h, k), (y2, a2, b2, l2, r2, h2, k2) in zip(samples, samples[1:]):
                if y <= v < y2:
                    t = (v - y) / (y2 - y)
                    x0 = a + (a2 - a) * t
                    x1 = b + (b2 - b) * t
                    f = (u - x0) / max(0.1, x1 - x0)
                    if 0 <= f <= 1:
                        d = max(
                            d,
                            (left_z + t * (l2 - left_z)) * (1 - f)
                            + (r + t * (r2 - r)) * f
                            + (h + t * (h2 - h)) * sqrt(4 * f * (1 - f)),
                        )
        return d

    for i, (pts, R) in enumerate(
        [
            ([(369, 440), (392, 429), (423, 421), (451, 419), (473, 422)], [0.06, 1.23, 1.72, 2.08, 0.05]),
            ([(568, 423), (588, 416), (612, 414), (641, 418), (676, 430)], [0.06, 1.65, 1.88, 1.14, 0.03]),
        ]
    ):
        pp = [cat([(*p, r) for p, r in zip(pts, R)], j / 68) for j in range(69)]
        env = [at(u, v) for u, v, r in pp]
        samples = []
        for j, (u, v, r) in enumerate(pp):
            d = max(env[k] - abs(k - j) * 1.3 for k in range(len(env))) + 0.5
            samples.append((u, v, d))
        stroke("Brow " + str(i), samples, [r for u, v, r in pp], "#140f1c")


def build():
    cap()
    veil()
    skirts()
    section("04 | Cheek locks")
    use("GLM • Head")
    temples()
    section("05 | Fringe")
    use("GLM • Head")
    fringe()
    filaments()
    brows()
