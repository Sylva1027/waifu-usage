"""A convex, velvet-covered sleep mask and two independently fluted ruffles."""

from math import cos, hypot, pi, sin, sqrt

import numpy as np
from studio import (
    ball,
    blend,
    clamp,
    interpolate,
    local,
    model,
    palette,
    q,
    quads,
    stroke,
    wrapline,
)

# A pair of contours, not a plane: the nose cutout is deeper than the ends.
# u, upper seam, lower seam
profile = [
    (354, 272, 272.6),
    (357, 257, 285),
    (365, 242, 295.5),
    (376, 230, 301),
    (397, 215, 305),
    (417, 207, 304),
    (449, 198, 294),
    (485, 194, 278),
    (512, 192, 270.5),
    (535, 192, 271.3),
    (570, 195, 285.7),
    (602, 202, 308),
    (625, 210, 320.5),
    (647, 221, 326.5),
    (663, 236, 324.3),
    (676, 258, 313),
    (681, 275, 300),
    (681.8, 289, 290.5),
]


def shell(u, v):
    t = clamp((u - 551) / 191)
    return (
        275 - 46 * t * t * (3 - 2 * t) - 0.00188 * (u - 531) ** 2 + 0.348 * (v - 300) - 0.00118 * (v - 300) ** 2
    )


def padded(u, v):
    t, b = interpolate(profile, u)
    w = clamp((v - t) / max(0.25, b - t))
    return shell(u, v) + 4 + 16 * sqrt(max(0, 4 * w * (1 - w) * (1 - ((u - 518) / 164) ** 2)))


def patch():
    p = []
    c = []
    n = 154
    m = 88
    hem = [[], []]
    for j in range(n + 1):
        a = pi * j / n
        u = 517.9 - 163.9 * cos(a)
        top, bt = interpolate(profile, u)
        for k in [0, 1]:
            hem[k].append((u, (top, bt)[k], shell(u, (top, bt)[k]) + 4))
        for i in range(m):
            b = 2 * pi * i / m
            y = top + (bt - top) * (0.5 - 0.5 * cos(b))
            z = sin(b)
            d = shell(u, y) + 4 + 16 * z * sin(a)
            p.append((u, y, d))
            h = 0.68 * clamp(z) + 0.32 * sin(a)
            color = blend("#16121d", "#383141", h)
            color = blend(color, "#0f0b1a", 0.21 * clamp((514 - u) / 124))
            light = clamp(1 - abs((u - 580) + 1.19 * (y - 217)) / 13)
            color = blend(color, "#685469", 0.26 * light * clamp(1 - abs(y - 208) / 39))
            color = blend(color, "#17111f", 0.21 * clamp((y - 271) / 53))
            c.append(color)
    f = quads(n + 1, m, True)
    f.extend([tuple(range(m - 1, -1, -1)), tuple(range(n * m, (n + 1) * m))])
    model("Velvet • padded insert", p, f, c, ink=0.21, edge="#0c0810")
    for hh in hem:
        stroke("Piping • velvet", hh, 1.87, "#100b15")
    for i, (lid, las) in enumerate(
        [
            (
                [(384, 252), (396, 259), (412, 262), (428, 260), (442, 253.5), (454, 245), (463, 236.5)],
                [((400, 259), (391, 272)), ((423, 261), (422, 274)), ((443, 253), (452, 264))],
            ),
            (
                [(581, 246), (588, 257), (600, 268), (615, 277), (633, 283), (647, 283), (657, 280)],
                [((594.5, 263), (584, 271)), ((616, 277), (612, 291)), ((639, 283), (644, 298))],
            ),
        ]
    ):
        for j, line0 in enumerate([lid] + las):
            w = 2.83 if j == 0 else 2.76
            wrapline(
                "Satin • stitch shadow",
                [(u, v + 1.45) for u, v in line0],
                w + 0.52,
                "#272131",
                lambda u, v: padded(u, v) + 0.71,
            )
            wrapline("Satin • moon " + str(i), line0, w, "#fefaff", lambda u, v: padded(u, v) + 2.25)
            for u, v in (line0[0], line0[-1]):
                ball(
                    "Stitch • rounded end", q(u, v, padded(u, v) + 2.05), (w * 0.97, w * 0.97, 2.65), "#fefaff"
                )


def perimeter():
    f = []
    n = 252
    for i in range(2 * n):
        a = i * pi / n
        u = 517.9 - 163.9 * cos(a)
        v = interpolate(profile, u)[int(i > n)]
        f.append((u, v))
    f.append(f[0])
    return f


def resample(points, n):
    diff = np.diff(points, axis=0)
    arc = np.cumsum([0] + list(np.linalg.norm(diff, axis=1)))
    x = np.linspace(0, arc[-1], n)
    return np.stack([np.interp(x, arc, y) for y in np.array(points).T], axis=1)


def accordion():
    path = resample(perimeter(), 841)
    N = len(path)
    M = 22
    p = []
    c = []
    seam = []
    for i, (u, v) in enumerate(path):
        tx, ty = path[(i + 4) % (N - 1)] - path[(i - 4) % (N - 1)]
        nx, ny = ty / hypot(tx, ty), -tx / hypot(tx, ty)
        # The inside folds gather near the nose. Increase their density
        # on the convex arc where the outer seam is substantially longer.
        t = i / (N - 1)
        theta = 2 * pi * (22 * t + 0.48 * sin(4 * pi * t) + 0.073 * sin(16 * pi * t))
        flounce = (0.5 - 0.5 * cos(theta)) ** 0.37
        wave = sin(theta + 0.52 * sin(10 * pi * t))
        width = 18.8 + 8.0 * flounce + 1.7 * sin(7 * theta / 22) + 1.75 * sin(3 * theta / 22)
        if ny > 0:
            width += 0.6
        for j in range(M):
            r = j / (M - 1)
            offset = -7 + (7 + width) * r
            bend = wave * r * 1.37
            x = u + nx * offset - ny * bend
            y = v + ny * offset + nx * bend
            p0 = theta + 0.88 * sin(pi * r) + 0.71 * sin(t * 2 * pi * 9)
            z = shell(x, y) - 2.5 + r * (3.0 + 5.2 * sin(p0)) + (1 - r) * (-1.0 + 3.9 * cos(2 * p0))
            p.append((x, y, z))
            # White, pink and lavender pigment on different parts of a fold.
            ridge = 0.5 + 0.5 * cos(p0)
            k = (0.27 + 0.27 * max(0, ny)) * (1 - r)
            col0 = blend("#fffbf8", "#ebd8e5", 0.25 + 0.24 * sin(p0) + k)
            col0 = blend(col0, "#ad93b5", clamp(1 - ridge * 3.6) * (0.84 - 0.40 * r))
            col0 = blend(
                col0, "#ab92b0", clamp((sin(p0 * 2.0 + 0.94) - 0.22) * 1.6) * clamp((0.91 - r) * 2.6) * 0.68
            )
            col0 = blend(col0, "#594062", clamp((0.36 - r) * 3.37) * 0.62)
            col0 = blend(col0, "#fffaff", clamp((r - 0.69) * 3) * 0.5)
            if ny > 0.05:
                col0 = blend(col0, "#927699", 0.18 * (1 - r))
            pull = clamp((0.76 - r) * 4)
            shadow = clamp((0.54 + 0.11 * sin(7 * theta / 22) - abs(sin(p0))) * 6)
            col0 = blend(col0, "#ae99b9", 0.41 * pull * shadow)
            col0 = blend(col0, "#fbf5ff", 0.68 * clamp((cos(p0 - 0.38) - 0.32) * 3.8) * clamp((r - 0.25) * 6))
            c.append(col0)
        seam.append(p[-1])
    faces = quads(N, M)
    # Return the hem over itself; this also gives the underside a color.
    for x, y, d in p[: M * N]:
        p.append((x, y, d - 4.2))
    c.extend([blend(clr, "#24172f", 0.46) for clr in c[: M * N]])
    faces.extend([tuple(i + N * M for i in f[::-1]) for f in faces[:]])
    for k in range(N - 1):
        j = k * M + M - 1
        faces.append((j, j + M, j + M + N * M, j + N * M))
    model("Lace • scalloped inner collar", p, faces, c)
    stroke(
        "Piping • lace silhouette",
        seam[::2],
        [1.27 + 0.9 * (1 + sin(4 * pi * j / (N - 1))) * 0.4 for j in range(0, N, 2)],
        "#100b17",
    )


def arch():
    rows = [
        (324, 255, 289),
        (343, 218, 260),
        (375, 190, 231),
        (412, 179, 224),
        (440, 168, 198),
        (470, 162, 196),
        (531, 161, 197),
        (584, 164, 206),
        (621, 170, 206),
        (649, 183, 223),
        (676, 202, 248),
        (702, 235, 290),
        (716, 271, 319),
        (724, 303, 340),
    ]
    edge = []
    p = []
    cs = []
    n = 150
    m = 24
    for i in range(n + 1):
        x = 324 + 400 * i / n
        v1, v2 = interpolate(rows, x)
        for j in range(m):
            a = j * 2 * pi / m
            y = v1 + (v2 - v1) * (0.5 - 0.5 * cos(a))
            d = shell(x, y) - 20 + sin(a) * 6.0
            p.append((x, y, d))
            cs.append(blend("#090812", "#383141", 0.5 + 0.29 * sin(x * 0.061) + 0.13 * sin(a)))
            if not j:
                edge.append(p[-1])
    model("Band • ebony", p, quads(n + 1, m, True), cs, ink=0.11)
    stroke("Band • bound edge", edge, 2, "#0d0713")
    # A second, larger, gathered frill.
    seg = resample([(x, interpolate(rows, x)[0]) for x in np.linspace(324, 724, 280)], 491)
    p = []
    c = []
    seam = []
    m = 18
    for i, (u, v) in enumerate(seg):
        a, b = seg[min(i + 5, len(seg) - 1)] - seg[max(i - 5, 0)]
        nx, ny = b / hypot(a, b), -a / hypot(a, b)
        t = i / (len(seg) - 1)
        phase = 2 * pi * (10.75 * t + 0.12 * sin(4 * pi * t))
        extent = clamp(1.85 - 5.1 * abs(t - 0.5), 0.44, 1)
        w = (22 + 17 * (0.5 - 0.5 * cos(phase)) ** 0.40 + 1.7 * sin(phase * 0.34)) * extent
        for j in range(m):
            s = j / (m - 1)
            x = u + nx * (w * s - 6)
            y = v + ny * (w * s - 6)
            z = shell(x, y) - 31 - 5 * s + 5.6 * cos(phase - 1.2)
            p.append((x, y, z))
            a = 0.5 + 0.5 * sin(phase + 0.72 * sin(s * 2.5))
            b = 0.5 + 0.5 * cos(2 * phase + 0.61 + 1.8 * s)
            color = blend("#fff8f9", "#eddce9", 0.4 * a + 0.3)
            color = blend(color, "#a78bb3", (0.73 * a**2 + 0.49 * b**2) * clamp(1.43 - s * 1.45))
            color = blend(color, "#80678e", clamp((b**3 - 0.49) * 2) * clamp(1 - s * 1.3) * 0.7)
            groove = clamp(3.5 * (cos(phase * 2 + 2 * s) - 0.18)) * clamp((0.81 - s) * 4)
            color = blend(color, "#9583a5", 0.41 * groove)
            color = blend(color, "#fffaff", 0.57 * clamp((a - 0.55) * 4) * clamp((s - 0.39) * 5))
            c.append(color)
        seam.append(p[-1])
    obj = model("Lace • raised crown", p, quads(len(seg), m), c)
    mod = obj.modifiers.new("Folded edge", "SOLIDIFY")
    mod.thickness = 0.04
    mod.offset = 0.0
    stroke("Lace • piping", seam, 2.67, "#110d1c")


def strap():
    n = 145
    m = 20
    verts = []
    colors = []
    for i in range(n + 1):
        a = 0.66 + (2 * pi - 1.32) * i / n
        for j in range(m):
            b = 2 * pi * j / m
            h = cos(b) * 5
            x = (179 + 24 * max(0, cos(a)) + h) * sin(a)
            v = 305 + 28 * cos(a - pi) + 15 * sin(b)
            depth = -8 + (183 + 31 * max(0, cos(a)) + h) * cos(a)
            verts.append(local(x, v, depth))
            colors.append(
                palette(
                    [(0.0, "#0d0b17"), (0.23, "#413549"), (0.36, "#241a2d"), (0.86, "#171323"), (1, "#100e1b")],
                    0.5 + 0.5 * sin(b),
                )
            )
    model("Elastic • rear band", verts, quads(n + 1, m, True), colors, ink=0.28)


def build():
    patch()
    accordion()
    arch()
    strap()
    ball("Gusset • under clasp", (715, 265, 111), (47, 31, 48), "#1d162a")
