"""Cutwork, lining and waist ornaments for GLM, in the standing maquette's units."""

from math import cos, sin, pi, tau, exp, radians
from functools import lru_cache

import bpy
import numpy as np
import studio
from reading_costume import pt, grid, surface, line, band, garment, enamel, norm, X, Y, P
from studio import blend, clamp, interpolate

SKIRT = "15 | Skirt · lined bell"
INK = "#120d19"
CLOTH = ["#0c0912", "#15111b", "#211b27", "#302834", "#473a4a", "#695671"]
LINEN = ["#615469", "#94859d", "#cbbbd1", "#ebddec", "#f7edf5", "#fff8fd"]
SILVER = ["#3a303f", "#736679", "#a598a9", "#d5c6d5", "#fff0f6", "#fffaff"]
NET = ["#1b1624", "#2c2538", "#453d58", "#5c5573", "#76718e", "#ad9cb7"]


def pulse(x):
    return exp(-x * x)


def ease(t):
    h = clamp(t)
    return h * h * (3 - 2 * h)


def diamond(name, surface_fn, u, v, x, y, color, inner=None):
    ring = [(0, -1), (1, 0), (0, 1), (-1, 0)]
    p = [surface_fn(u + i * x, v + j * y) for i, j in ring]
    if inner is not None:
        p.extend(surface_fn(u + i * x * inner, v + j * y * inner) for i, j in ring)
        faces = [(i, (i + 1) % 4, (i + 1) % 4 + 4, i + 4) for i in range(4)]
    else:
        faces = [tuple(range(4))]
    surface(name, p, faces, color, threshold=0)


def rail(name, path, n, color):
    # Build the trim on the same section knots as the cloth. Flat ribbons
    # preserve the taper at a turn and the squared corners in the drawing.
    def sample(t, u):
        return path(t, u - 0.5), color(t) if callable(color) else color

    grid(name, sample, n, 2, False, threshold=0)


@lru_cache(maxsize=8192)
def section(t):
    return interpolate([(0, 115, 81), (0.20, 170, 111), (0.47, 241, 164), (0.78, 289, 214), (1, 312, 236)], t)


def bell(a, t, z=0):
    w, d = section(t)
    f = 16 * a + 0.64 * sin(3 * a + 1.07 * t) + 0.37 * sin(7 * a - t)
    crease = (sin(f) + 0.17 * sin(2 * f)) * (2 + 3 * t)
    crease *= 0.18 + 0.82 * ease((abs(a) - 0.305) / 0.19)
    v = 893 + 351 * t + t * t * (1.55 * sin(7 * a) + 0.72 * cos(18 * a) - 6 * (1 - cos(a)))
    return pt((w + z + crease) * sin(a), v, 4 + (d + z + crease) * cos(a))


def underdress():
    def pleats(t, u):
        a = tau * (u - 0.5)
        f = 16 * a + 0.64 * sin(3 * a + 1.07 * t) + 0.37 * sin(7 * a - t)
        h = 0.27 + 0.116 * cos(a) - 0.044 * sin(a) + 0.056 * sin(8 * a + 0.5 * t) + 0.056 * sin(f)
        h += 0.057 * clamp((cos(f + 0.34) - 0.05) * 16) - 0.156 * clamp((-cos(f) - 0.63) * 8)
        h -= 0.13 * pulse((abs(a) - 0.355) / 0.06)
        h -= 0.11 * ease((0.90 - t) / 0.21)
        h += 0.069 * pulse((t - 0.88) / 0.18)
        h += 0.083 * ease((cos(f) - 0.64) / 0.13) * pulse((t - 0.83) / 0.27)
        h -= 0.089 * ease((panel_end(abs(a)) + 0.224 - t) / 0.02)
        return bell(a, t), band(CLOTH, h)

    grid("Faille · lantern pleats", pleats, 54, 480, threshold=0.105)

    # Recess the lining behind the outer piping where the two layers overlap.
    def frills(t, u):
        a = tau * (u - 0.5)
        f = 43 * a + 0.83 * sin(7 * a) + 0.62 * sin(3 * a) + 0.27 * t * cos(13 * a)
        delta = 0.535 * cos(f) + 0.312 * sin(f)
        p = bell(a, 1, -18 + 22 * t + (5 + 6 * t) * (sin(f) + 0.23 * sin(2 * f + 0.63))) + Y * (
            -20 + 59 * t - 3.1 * cos(f) + 1.05 * cos(2 * f)
        )
        h = 0.391 + 0.116 * cos(a) - 0.022 * sin(a) + 0.107 * cos(f) + 0.075 * sin(f) + 0.206 * t
        h -= 0.20 * clamp((0.47 - t) * 11) + 0.23 * clamp((-delta - 0.34) * 6)
        h -= 0.225 * clamp((0.211 - 0.6 * (t - 0.47) - abs((f / tau) % 1 - 0.352)) * 17)
        h += 0.094 * clamp((delta - 0.34) * 8)
        h -= 0.086 * clamp((sin(f + 0.6) - 0.806) * 15)
        return p, band(NET, h)

    grid("Organza · crimped flounce", frills, 16, 860, threshold=0.086)
    line("Organza · rolled edge", [frills(1, u)[0] for u in np.linspace(0, 1, 861)], 1.67, INK)

    def silver(t):
        a = tau * t
        return band(SILVER, 0.521 + 0.27 * cos(16 * a + sin(6 * a)) + 0.081 * sin(a * 51))

    for t, w, col in [(1, 0.009, INK), (0.982, 0.015, silver), (0.957, 0.0054, silver)]:
        rail("Faille · metallic hem", lambda u, y: bell(tau * (u - 0.5), t + w * y, 1.7), 652, col)
    for i in range(22):
        a = 0.44 + i * (tau - 0.88) / 21
        if a > pi:
            a -= tau
        k = 1.0 if min(i, 21 - i) % 2 == 0 else 0.37
        diamond("Faille · spangle", lambda a, t: bell(a, t, 2.6), a, 0.925, 0.018 * k, 0.024 * k, "#f2e4ee")
    line("Faille · bottom", [bell(a, 1, 1.8) for a in np.linspace(-pi, pi, 620)], 1.3, INK)


def apron():
    def on(a, t, z=0):
        return bell(a, t, 3.8 + z) + Y * (5 * t)

    def ground(t, u):
        a = 0.354 * (u * 2 - 1)
        h = 0.808 - 0.156 * (a / 0.36) ** 2 - 0.163 * (1 - t) ** 2
        h -= 0.119 * ease((abs(a) - 0.254) / 0.075)
        h -= 0.145 * pulse((a + 0.185 - 0.09 * t) / 0.018) * (1.25 - t)
        h -= 0.115 * clamp((a - 0.167 + 0.08 * t) * 68) * pulse((a - 0.179 + 0.08 * t) / 0.072) * (1.1 - t)
        h += 0.060 * pulse((a + 0.159 - 0.09 * t) / 0.067) + 0.028 * cos(13 * a)
        # Two hard-edged cast shadows from the lapels, across the silk inset.
        h -= 0.26 * ease((0.446 - 0.26 * abs(a) - t) / 0.017) * ease((abs(a) - 0.14 * (t / 0.39) ** 2) / 0.01)
        h -= 0.183 * ease((0.614 - 0.276 * abs(a) - t) / 0.014) * ease((a - 0.254) / 0.01)
        return on(a, t), band(LINEN, h)

    grid("Plastron · alabaster", ground, 136, 147, False, threshold=0.02)
    for s in (-1, 1):
        rail("Plastron · edging", lambda t, u: on(s * (0.352 + 0.009 * u), t, 1.1), 72, INK)
        for a, t, w in [(0.307, 0.968, 0.019), (0.277, 0.943, 0.009)]:

            def tint(k):
                return band(CLOTH, 0.33 + 0.19 * k)

            rail("Plastron · side braid", lambda k, u: on(s * (a + w * u), t * k, 1.2), 76, tint)
            rail(
                "Plastron · bottom braid",
                lambda k, u: on(s * (0.058 + k * (a - 0.056)), t + w * 0.85 * u, 1.3),
                60,
                lambda k: band(CLOTH, 0.48 + 0.19 * k),
            )
        for x, t, r in [(0.242, 0.919, 0.013), (0.258, 0.887, 0.015), (0.214, 0.927, 0.011)]:
            diamond("Silk · leaf", lambda a, t: on(a, t, 2), s * x, t, r, r * 1.44, "#504358")
        # Alternating dark and pale threads in the chevron around the stone.
        for pts, color in [
            ([(0.002, 0.993), (0.008, 0.969), (0.114, 0.898), (0.116, 0.908)], "#4c3c54"),
            ([(0.095, 0.926), (0.124, 0.884), (0.159, 0.877), (0.115, 0.917)], "#4e4057"),
            ([(0.003, 0.957), (0.07, 0.905), (0.10, 0.90), (0.00, 0.972)], "#80738c"),
        ]:
            surface("Silk · plume", [on(s * a, t, 3) for a, t in pts], [(0, 1, 2, 3)], color, threshold=0)
    for t, r in [(0.618, 0.014), (0.557, 0.023), (0.501, 0.027)]:
        diamond("Petit point · damson", lambda a, t: on(a, t, 1.7), 0, t, r, r * 1.07, "#4d4257")
    diamond("Petit point · light", lambda a, t: on(a, t, 2.6), 0, 0.505, 0.009, 0.011, "#ede0ec")
    for i in range(-3, 4):
        for j in range(-3, 4):
            if i * j and (abs(i) != abs(j) or abs(i) == 3):
                continue
            x = 0.037 * i
            t = 0.735 + 0.030 * j
            color = blend("#201a29", "#52445b", 0.59 * pulse((x - 0.01) / 0.043))
            surface(
                "Petit point · lattice",
                [
                    on(x + du, t + dv, 2)
                    for du, dv in [(-0.015, -0.013), (0.015, -0.013), (0.015, 0.013), (-0.015, 0.013)]
                ],
                [(0, 1, 2, 3)],
                color,
                threshold=0,
            )
    rail("Lattice · warp", lambda k, u: on(0.007 * u, 0.635 + 0.2 * k, 1.6), 16, "#322a3a")
    for s in (-1, 1):
        rail("Lattice · weft", lambda k, u: on(s * 0.112 * k, 0.735 + 0.008 * u, 1.6), 14, "#322a3a")
    crystal(on(0, 0.896, 4), 15.5, night=True)


def panel_end(a):
    a = min(a, tau - a)
    return 0.055 + 0.726 * (1 - exp(-((max(0, a - 0.235) / 0.82) ** 1.67))) + 0.021 * sin(5 * a)


def overskirt():
    def shell(a, t, z=0):
        return bell(a, t * panel_end(a), 22 + 18 * t + 5 * sin(a * 13 + 0.8 * t) + z)

    def angular(u):
        return 0.235 + (tau - 0.47) * u

    def fabric(t, u):
        a = angular(u)
        f = 13 * a + 0.8 * t
        h = 0.405 + 0.077 * cos(a) - 0.069 * sin(a) + 0.094 * sin(f) - 0.032 * sin(7 * a + t)
        h += 0.195 * pulse((cos(f) - 0.54) / 0.45) * clamp((sin(f) + 0.05) * 9)
        h += 0.08 * pulse((sin(f) - 0.373) / 0.119) * pulse((t - 0.59) / 0.327)
        h -= 0.16 * clamp((cos(f - 0.34) - 0.85) * 18)
        h += 0.061 * ease((t - 0.88) / 0.13) - 0.147 * (1 - t) ** 2
        return shell(a, t), band(CLOTH, h)

    grid("Peplum · satin", fabric, 52, 554, False, threshold=0.14)
    for t, w in [(1, 0.014), (0.943, 0.019), (0.913, 0.007)]:

        def path(u, y):
            a = angular(u)
            return shell(a, t + w * y, 1.6)

        def silver(u):
            f = angular(u) * 13
            return band(SILVER, 0.605 + 0.208 * sin(f) + 0.19 * sin(7 * f / 13) + 0.15 * sin(2 * f))

        rail("Peplum · silver", path, 594, INK if t == 1 else silver)
    line("Peplum · ink", [shell(angular(u), 1, 0.7) for u in np.linspace(0, 1, 600)], 1.92, INK)
    for a in [1.114, 2.128, tau - 1.114, tau - 2.128, pi]:
        for dy, x, y, color, k in [(0.01, 0.053, 0.096, INK, None), (0, 0.043, 0.081, "#ecdeec", 0.58)]:
            diamond(
                "Peplum · lozenge", lambda a, t: shell(a, t, 3 + int(bool(k))), a, 0.803 + dy, x, y, color, k
            )

    # The edge is pinched towards the lining every other pleat. Its inner
    # layer remains in shadow even where the outer lip catches the light.
    def crease(a):
        b = min(a, tau - a)
        f = (b - 0.235) / (pi - 0.235) * 18 + 0.078 * sin(7 * b) + 0.044 * sin(11 * b)
        return b, f % 1

    def edge(a, t, z=0):
        b, f = crease(a)
        fold = 1 - 2 * abs(f - 0.72) / (0.72 if f < 0.72 else 0.28)
        k = ease((pi - b) / 1.4)
        theta = (0.061 + 0.006 * sin(11 * b)) * k * fold * (0.38 + 0.62 * t)
        q = (
            panel_end(a)
            - 0.088
            + (0.263 + 0.016 * sin(13 * b) + 0.018 * cos(6 * b) + 0.035 * pulse((b - 1.117) / 0.244)) * t
        )
        p = bell(a + theta * (1 if a < pi else -1), q, 19 + 6 * t + 8 * fold + z)
        return p + Y * t * (-4 * fold - 3 * cos(tau * f + 0.32))

    def fan(t, u):
        a = angular(u)
        b, f = crease(a)
        h = 0.513 + 0.081 * cos(a) - 0.021 * sin(a) + 0.148 * t + 0.078 * sin(tau * f)
        h += 0.104 * clamp((0.743 - f) * 17) - 0.289 * clamp((f - 0.738) * 26)
        h -= 0.229 * clamp((0.689 - t - 0.104 * sin(tau * f)) * 12)
        h -= 0.127 * ease((f - 0.38 + 0.24 * (t - 0.6)) / 0.042) * pulse((f - 0.377) / 0.194)
        h += 0.057 * sin(tau * f * 2 + 0.47)
        return edge(a, t), band(LINEN, h)

    grid("Broderie · fan pleats", fan, 27, 1425, False, threshold=0.07)
    for t in (0.817, 0.878):
        rail(
            "Broderie · piping",
            lambda u, v: edge(angular(u), t + 0.017 * v, 1.1),
            1424,
            lambda u: band(LINEN, 0.48 + 0.135 * cos(angular(u) * 32)),
        )
    line("Broderie · edge", [edge(angular(u), 1) for u in np.linspace(0, 1, 1425)], 1.05, "#44354b")
    for s in (-1, 1):

        def collar(u, t, z=0):
            a = s * (0.002 + 0.829 * u + 0.187 * t * t * (1 - u))
            q = t * (0.375 - 0.185 * u + 0.016 * cos(u * pi))
            return bell(a, q, 14 + 13 * (1 - t) + 27 * ease(u / 0.49) + 6 * sin(u * pi) + z)

        def lapel(t, u):
            h = 0.398 - 0.048 * s + 0.104 * sin(u * pi * 3.5 + 0.74 * t) + 0.049 * t
            h -= 0.103 * clamp((0.11 - u + 0.05 * t) * 19) + 0.111 * (1 - t)
            h += 0.102 * clamp((u - 0.451 + 0.085 * t) * 54) * pulse((u - 0.44 + t * 0.085) / 0.16)
            h -= 0.16 * pulse((t - 0.30 + 0.06 * u + 0.22 * u * u) / 0.042) * ease((0.69 - u) / 0.11)
            return collar(u, t), band(CLOTH, h)

        grid("Turnback · velvet", lapel, 28, 48, False, threshold=0.05)
        for t, w, c in [(1, 0.04, INK), (0.905, 0.032, "#f9edf4"), (0.855, 0.011, "#c6b5ca")]:
            rail(
                "Turnback · horizontal",
                lambda k, v: collar((1 - t) * 0.63 + k * (0.37 + 0.63 * t), t + v * w, 1.6),
                48,
                c,
            )
            rail("Turnback · vertical", lambda k, v: collar((1 - t) * 0.63 + 0.74 * w * v, t * k, 1.6), 48, c)
        diamond("Turnback · stitch", lambda u, t: collar(u, t, 3), 0.18, 0.79, 0.047, 0.08, "#fff4fb", 0.5)
        diamond("Turnback · point", lambda u, t: collar(u, t, 3), 0.18, 0.680, 0.013, 0.019, "#fff4fb")


def crystal(c, r, night=False, tangent=Y):
    ey = norm(tangent)
    ex = norm(np.cross(ey, P - 0.112 * X))
    ez = norm(np.cross(ex, ey))
    dark = ["#031147", "#356add", "#2cafff", "#072a88"]
    pale = ["#8294ba", "#dde7ff", "#eedbe5", "#7e8eba"]
    silver = ["#a399b3", "#fffafc", "#95879c", "#5d5162"]
    shape = [-ey * 1.16, ex * 0.93, ey * 1.17, -ex * 0.93]

    def at(p, k, z):
        return c + r * (k * p + z * ez)

    vertices = []
    colors = []
    faces = []

    def facet(pts, col):
        faces.append(tuple(range(len(vertices), len(vertices) + len(pts))))
        vertices.extend(pts)
        colors.extend(col if isinstance(col, list) else [col] * len(pts))

    facet([at(p, 1.13, -0.22) for p in shape], "#332738")
    for k, j, z, depth, col in [
        (1.13, 1.13, -0.22, 0.22, [INK] * 4),
        (1.13, 1, 0.22, 0.23, [INK] * 4),
        (1, 0.847, 0.23, 0.34, silver),
        (0.847, 0.653, 0.34, 0.26, silver[::-1]),
        (0.653, 0.591, 0.26, 0.26, [INK] * 4),
    ]:
        for i, p in enumerate(shape):
            q = shape[(i + 1) % 4]
            facet([at(p, k, z), at(q, k, z), at(q, j, depth), at(p, j, depth)], col[i])
    for i, p in enumerate(shape):
        a, b = at(p, 0.591, 0.26), at(shape[(i + 1) % 4], 0.591, 0.26)
        tone = (dark if night else pale)[i]
        facet([a, b, at(ex * 0.025 - ey * 0.138, 1, 0.62)], [tone, tone, blend(tone, "#fbf8fe", 0.15)])
    facet(
        [at(ex * x + ey * y, 1, 0.632) for x, y in [(-0.54, -0.14), (0, -0.21), (0.53, -0.14), (0, -0.09)]],
        "#eff4ff",
    )
    facet(
        [at(ex * x + ey * y, 1, 0.631) for x, y in [(-0.056, -0.14), (0, -0.5), (0.056, -0.14), (0, 0.11)]],
        "#dfedff",
    )
    surface("Baguette · cut", vertices, faces, colors, threshold=0, smooth=False)


def waist_chain():
    # Each eye is pitched relative to its neighbour, tangent to a single
    # catenary. Vary the rim contribution around the section like silver wire.
    def centre(t):
        return pt(-75 + 194 * t, 895 + 25 * t + 34 * sin(t * pi), 138 + 34 * t + 28 * sin(t * pi))

    for i in range(18):
        t = i / 17
        o = centre(t)
        x = norm(centre(t + 0.01) - centre(t - 0.01))
        y = norm(np.cross(P, x))
        if i % 2:
            y = norm(0.69 * y + 0.723 * np.cross(x, y))
        z = np.cross(x, y)

        def link(t, u):
            a, b = t * tau, u * tau
            e = x * cos(a)
            v = y * sin(a)
            p = o + e * 7.2 + v * 3.8
            n = norm(e * 0.57 + v) * cos(b) + z * sin(b)
            return p + n * 1.36, band(SILVER, 0.58 + 0.28 * (-n[0] - n[1]) + 0.11 * cos(2 * a))

        grid("Sautoir · link", link, 18, 8, threshold=0.086)


def bow(c):
    ex = norm(X - 0.204 * Y - 0.2 * P)
    ez = norm(P + 0.2 * X)
    ey = np.cross(ez, ex)
    for s in (-1, 1):

        def silk(t, u):
            # Rolled loops. Advance through the hollow, with the fold and its
            # return on opposite sides of the loop at a given height.
            a = tau * u
            x = (5 + t * (59 - 6 * s) - 6 * t**5 * abs(sin(a)) ** 6) * s
            y = sin(a) * (14 + 26 * t) + 0.071 * x + 12 * max(0, -sin(a)) * (0.9 - 0.8 * t**4)
            d = (8 + t * 12) * cos(a) - 4 * sin(a * 3 + 0.25 * s) - 13 * t**2
            p = c + x * ex + y * ey + d * ez
            h = 0.345 + 0.184 * t + 0.104 * cos(a * 4 + 0.64 * t) + 0.086 * sin(a * 7)
            h += 0.301 * pulse((sin(a) + 0.29 * t - 0.47) / 0.17) * sin(t * pi)
            h += 0.283 * pulse((sin(a) - 0.47 * t + 0.48) / 0.15) * sin(t * pi)
            h -= 0.142 * clamp((0.495 - t) * 16) + 0.116 * clamp((-cos(a) + 0.23) * 8)
            h += 0.706 * clamp((t - 0.828) * 14) * clamp(0.45 - 0.59 * sin(a) + 0.25 * s)
            if t > 0.999:
                h = 0.04
            return p, band(CLOTH, h)

        grid("Rosette · silk", silk, 44, 64, threshold=0.185)
        line("Rosette · edge", [silk(1, a)[0] for a in np.linspace(0, 1, 96)], 1.95, INK)

        def streamer(t, u):
            x = t * (47 * s - 4) + (u - 0.5) * (23 + 19 * t)
            y = t * (87 + 13 * s - 24 * (1 - abs(2 * u - 1)))
            d = -19 + 21 * t - 5 * sin(5 * pi * u + 0.32 * t) - 19 * s * t
            h = 0.354 + 0.117 * sin(u * 6 * pi) + 0.057 * t + 0.065 * cos(u * 7)
            if t < 0.5 - 0.15 * s * (u - 0.5):
                h -= 0.17
            return c + x * X + y * Y + d * P, band(CLOTH, h)

        grid("Rosette · tails", streamer, 32, 31, False, threshold=0.08)
        line("Rosette · notch", [streamer(1, u)[0] for u in np.linspace(0, 1, 18)], 1.65, INK)
        for b in (0, 1):
            line("Rosette · sides", [streamer(t, b)[0] for t in np.linspace(0, 1, 17)], 1.4, INK)
    enamel("Rosette · insignia", c + ez * 25, 22, ex, ey, ez)


def ribbon(rows, white=False, stones=()):
    def silk(t, u):
        x, v, d, w = studio.cat(rows, t)
        h = 0.42 + 0.138 * sin(u * 9 + t) + 0.273 * t if white else 0.65 - 0.22 * u + 0.281 * sin((u + t) * 12)
        p = pt(x + (u - 0.5) * w, v + (u - 0.5) * w * 0.61 * t, d + (1.2 if white else 0.35) * sin(u * 9))
        if white:
            return p, band(LINEN, h)
        return p, blend("#141126", "#3c9eff", h)

    grid("Braid · tab", silk, 24, 12, False, threshold=0.06)
    for u in (0, 1):
        line("Braid · ink", [silk(t, u)[0] for t in np.linspace(0, 1, 33)], 1.24, INK)
    line("Braid · ink", [silk(1, u)[0] for u in np.linspace(0, 1, 9)], 1.34, INK)
    for k, r in stones:
        p = silk(k, 0.5)[0]
        slope = silk(k + 0.01, 0.5)[0] - silk(k - 0.01, 0.5)[0]
        crystal(p + P * (0.16 * r), r, tangent=slope)
    if not white:
        for t, k in [(0.33, 0.5), (0.43, 1), (0.69, 0.47), (0.9, 0.43)]:
            diamond(
                "Braid · sparkle",
                lambda a, t: silk(t, a)[0] + P * 0.77,
                0.45,
                t,
                0.42 * k,
                0.064 * k,
                "#f6f0ff",
            )


def sash():
    garment("Sash", [(0, 862, 2, 138, 100), (0, 900, 2, 155, 122), (0, 927, 4, 177, 141)], CLOTH)
    waist_chain()
    ribbon([(128, 916, 139, 8), (144, 1029, 154, 9), (153, 1135, 206, 8)], white=True)
    ribbon([(109, 918, 148, 35), (111, 988, 169, 35), (118, 1049, 183, 35)], white=True)
    ribbon([(117, 915, 155, 27), (131, 986, 175, 29), (137, 1022, 189, 26)], white=True)
    crystal(pt(119, 919, 171), 22, True, pt(0, 1, 0.26))
    ribbon([(119, 926, 172, 10), (122, 978, 192, 12), (125, 1017, 203, 10)], stones=[(0.37, 14)])
    bow(pt(181, 920, 135))
    ribbon([(191, 935, 152, 6), (212, 972, 155, 5), (222, 1029, 152, 5)])
    ribbon(
        [(184, 932, 153, 7), (201, 1026, 174, 7), (213, 1137, 191, 7)],
        stones=[(0.404, 9.3), (0.729, 14.4), (0.887, 9.9)],
    )

    def tassel(t, u):
        a = tau * u
        w = 2.6 + 6.7 * t + 0.42 * sin(a * 7)
        p = pt(213 + 4 * t + w * sin(a), 1134 + t * 43 - 2.2 * cos(a * 3) * t**6, 191 + 4 * t + w * cos(a))
        h = 0.653 + 0.133 * sin(a * 6) - 0.14 * sin(a) + 0.18 * t - 0.41 * pulse((t - 0.04) / 0.12)
        return p, band(LINEN, h)

    grid("Tassel · silk", tassel, 25, 58, threshold=0.209, caps=True)
    line("Tassel · fringe", [tassel(1, u)[0] for u in np.linspace(0, 1, 63)], 0.76, INK)


def portrait(group):
    # Keep the same waist turn and falloff as the original still-life version.
    theta = radians(-4.5)
    for ob in group.objects:
        vertices = ob.data.vertices if ob.type == "MESH" else ob.data.splines[0].points
        dim = 3 if ob.type == "MESH" else 4
        co = np.empty(len(vertices) * dim, dtype=np.float32)
        vertices.foreach_get("co", co)
        q = co.reshape(-1, dim)
        v = 400 - 100 * q[:, 2]
        x = q[:, 0].copy()
        y = q[:, 1].copy()
        w = np.clip((1050 - v) / 280, 0, 1)
        q[:, 0] = cos(theta) * x - sin(theta) * y + 0.26 * w * w * (3 - 2 * w) - 0.03
        q[:, 1] = sin(theta) * x + cos(theta) * y
        vertices.foreach_set("co", co)
        ob.data.update_tag()


def build():
    group = bpy.data.collections[SKIRT]
    for ob in list(group.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    prior = studio.COLLECTION
    studio.COLLECTION = group
    studio.PARTS[SKIRT] = bpy.data.objects["Pelvis · sacrum"]
    try:
        underdress()
        apron()
        overskirt()
        sash()
        if bpy.data.objects["GLM • Head"].get("Portrait"):
            portrait(group)
    finally:
        studio.COLLECTION = prior
