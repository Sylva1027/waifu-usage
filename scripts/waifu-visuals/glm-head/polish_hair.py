"""Ink-edged sections of GLM's loose hair. The shorter face-framing locks
retain their existing view correctives. All pigment is bound to the mesh.
"""

from math import pi, tau

import bpy
import numpy as np

import studio
from reading_costume import line, surface


def unit(a):
    return np.clip(a, 0, 1)


def ease(a):
    a = unit(a)
    return a * a * (3 - 2 * a)


def tint(rgb, pigment, alpha):
    return rgb + (np.asarray(pigment) - rgb) * unit(alpha)[..., None]


def ink(t, a, seed, kind, rim):
    """Violet reflected light, branching across the ridge and narrowing at the ends."""
    u, z = np.sin(a), np.cos(a)
    drift = 0.14 * np.sin(5.7 * t + seed * 0.63) + 0.09 * np.sin(2 * t + seed * 1.73)
    f = u - drift
    spine = np.exp(-(((f + 0.29) / 0.55) ** 2))
    wing = unit((np.abs(f) - 0.61) * 4)
    shaft = 0.6 * np.abs(z) + 0.37 * spine - 0.22 * wing
    shaft += 0.065 * np.sin(18 * (f + 0.06 * t) + seed) * np.sin(pi * t)
    base = tint(np.array((16, 12, 27)), (48, 41, 62), shaft)
    base = tint(base, (16, 12, 23), unit((0.45 - t) * 3) * 0.87)
    flow = ease((t - 0.39 + 0.08 * np.sin(seed * 1.71) + 0.055 * f) / 0.52)
    if kind == "lining":
        lapis = tint(np.array((15, 16, 37)), (61, 81, 149), shaft)
        lapis = tint(lapis, (89, 112, 183), 0.26 * spine * flow)
        base = tint(base, lapis, 0.24 + flow)
    elif kind != "temple":
        lapis = tint(np.array((19, 19, 35)), (62, 70, 118), shaft)
        base = tint(base, lapis, flow * (0.91 if kind == "silk" else 0.49))
    else:
        base = tint(base, (103, 85, 118), flow * spine * 0.34)
    if kind == "reverse":
        base = tint(base, (40, 33, 55), 0.88 * unit((0.4 - t) * 4))
    # Hard calligraphic streaks with a fine cut into their trailing edge.
    window = np.maximum(0, 1 - np.abs(t - 0.52 - 0.09 * np.cos(seed)) / 0.32)
    glint = unit((window * 0.34 - np.abs(f - 0.55 - 0.045 * window)) * 24)
    blade = unit((window * 0.035 - np.abs(f + 0.16)) * 35)
    spec = unit((window * 0.018 - np.abs(f + 0.25)) * 24)
    notch = unit((np.abs(f - 0.49) - 0.018) * 47)
    base = tint(base, (208, 187, 227), (0.78 * glint * notch + 0.29 * blade + 0.26 * spec) * rim)
    shadow = unit((window * 0.059 - np.abs(f - 0.27)) * 27)
    base = tint(base, (14, 10, 22), 0.48 * shadow + 0.27 * wing)
    return tint(base, (14, 11, 25), unit((0.29 - np.abs(z)) * 8))


def curl(name, side, knots, seed, kind, rim, tilt, hero):
    # Sections perpendicular to each hand-drawn arc, with their ridges
    # turning in depth. Coordinates are lateral, vertical, depth, radius.
    n = 14 * (len(knots) - 1) + 1
    m = 48 if max(row[3] for row in knots) >= 9 else 24
    samples = np.linspace(0, 1, n)
    t = samples[:, None]
    a = np.arange(m)[None, :] * tau / m
    x, y, p, r = np.array([studio.cat(knots, f) for f in samples]).T[:, :, None]
    radius = np.maximum(0.08, r * (0.79 if kind == "silk" else 1))
    dx, dy = np.gradient(x, axis=0), np.gradient(y, axis=0)
    length = np.maximum(0.01, np.hypot(dx, dy))
    twist = tilt + 0.23 * np.sin(6 * t + seed)
    u = radius * np.sin(a)
    # Retain thickness around the sides under an actual quarter-turn.
    dp = radius * np.cos(a) * (0.57 if kind != "lining" else 0.68) + twist * u
    sx = side * (x + u * dy / length)
    sy = y - u * dx / length
    if hero:
        # Keep the roots buried under the tilted crown in the embrace pose.
        sx = (sx + 0.309 * p) / 0.951
        sy = sy - 26 - 0.1045 * (0.309 * sx + 0.951 * p)
    elif kind != "reverse":
        if side < 0:
            sx = sx + 32 * ease((sy - 545) / 290)
        # The long ends fall behind the shoulders in the standing pose.
        p = p - (43 + 27 * np.sin(seed)) * ease((y - 570) / 286) + 32 * ease((y - 893) / 155)
    v = np.stack((sx, sy, p + dp), -1)
    c = ink(t, a, seed, kind, rim * (0.52 if kind == "reverse" else 1))
    faces = studio.quads(n, m, True, side > 0)
    faces.extend([tuple(reversed(range(m))), tuple(range((n - 1) * m, n * m))])
    if side > 0:
        faces[-2:] = [f[::-1] for f in faces[-2:]]
    surface(name, v.reshape(-1, 3), faces, c.reshape(-1, 3), edge="#100b1b", threshold=0.21)
    if rim >= 0.53:
        # A narrow, broken edge of light on the fold, following the section.
        lo, hi = int(n * (0.15 + 0.11 * np.sin(seed))), int(n * (0.77 + 0.06 * np.cos(seed)))
        angle = 0.89 if kind != "reverse" else 2.28
        steps = np.linspace(0, pi, hi - lo)
        path = v[lo:hi, round(m * angle / tau)]
        radii = (0.18 + np.sin(steps) ** 1.2) * rim
        line(name + " · light", path, radii, "#9484ab" if kind != "reverse" else "#645678")
    for k in (m // 4, 3 * m // 4):
        edge = (0.22 + 1.19 * np.sin(pi * samples) ** 0.55) * unit(radius[:, 0] / 3)
        line(name + " · outline", v[:, k], edge, "#100b1b")


def cascade(hero):
    # Ribbons in the negative space between the rim and the sleeve,
    # running from the nape around to the outside of the skirt.
    for side in (-1, 1):
        left = side < 0

        def lock(name, kind, rim, tilt, *knots):
            index = sum(ord(c) for c in name) % 23 + 3 * side
            curl("Tress · " + name, side, knots, index, kind, rim, tilt, hero)

        lock(
            "lining",
            "lining",
            0.11,
            -0.3,
            (145, 507, -106, 10),
            (153, 648, -119, 52),
            (172, 769, -143, 68),
            (200, 909, -118, 67),
            (176, 992, -133, 42),
            (157, 1027, -147, 0),
        )
        lock(
            "iris",
            "lining",
            0.17,
            -0.16,
            (186, 490, -84, 5),
            (192, 665, -85, 35),
            (233, 810, -105, 56),
            (248, 915, -119, 44),
            (215, 970, -134, 27),
            (178, 1015, -142, 0),
        )
        lock(
            "cobalt",
            "lining",
            0.24,
            0.32,
            (178, 557, -95, 5),
            (190, 702, -92, 31),
            (201, 838, -88, 34),
            (172, 973, -96, 26),
            (198, 1023, -94, 0),
        )
        if left:
            lock(
                "lagoon",
                "silk",
                0.28,
                -0.13,
                (150, 513, -105, 3),
                (177, 715, -142, 41),
                (227, 827, -147, 43),
                (261, 945, -162, 36),
                (244, 1023, -181, 27),
                (200, 1075, -192, 0),
            )
            lock(
                "return",
                "silk",
                0.43,
                -0.18,
                (198, 578, -84, 3),
                (235, 705, -116, 16),
                (294, 781, -153, 18),
                (307, 859, -199, 12),
                (274, 951, -197, 10),
                (262, 1040, -185, 12),
                (279, 1073, -177, 0),
            )
            lock(
                "loop",
                "silk",
                0.92,
                -0.14,
                (214, 498, -24, 2),
                (217, 619, -65, 13),
                (270, 703, -82, 12),
                (347, 766, -121, 11),
                (391, 828, -146, 9),
                (392, 908, -180, 13),
                (389, 991, -196, 16),
                (346, 1037, -211, 14),
                (305, 1043, -219, 9),
                (255, 1010, -221, 0),
            )
            lock(
                "split",
                "silk",
                0.44,
                -0.1,
                (214, 536, -36, 7),
                (219, 626, -48, 16),
                (264, 711, -94, 16),
                (298, 791, -118, 20),
                (302, 869, -144, 13),
                (257, 929, -186, 0),
            )
            lock(
                "plume",
                "silk",
                0.19,
                0.12,
                (198, 562, -77, 3),
                (217, 691, -82, 29),
                (268, 818, -99, 32),
                (321, 910, -130, 29),
                (351, 999, -138, 19),
                (351, 1081, -144, 10),
                (316, 1128, -148, 0),
            )
            lock(
                "swallow",
                "silk",
                0.27,
                -0.21,
                (192, 567, -61, 8),
                (220, 692, -68, 27),
                (271, 791, -76, 31),
                (321, 870, -77, 32),
                (354, 955, -89, 19),
                (350, 1012, -114, 14),
                (318, 1049, -144, 8),
                (279, 1057, -153, 0),
            )
            lock(
                "train",
                "silk",
                0.41,
                0.11,
                (199, 524, -21, 5),
                (200, 641, -44, 23),
                (245, 763, -49, 23),
                (293, 834, -66, 27),
                (308, 935, -78, 20),
                (307, 1012, -90, 16),
                (292, 1069, -94, 10),
                (254, 1094, -108, 0),
            )
            lock(
                "blade",
                "silk",
                1.1,
                -0.23,
                (171, 472, 3, 2),
                (178, 588, -8, 14),
                (210, 684, -14, 21),
                (268, 770, -22, 19),
                (337, 826, -28, 16),
                (390, 902, -48, 13),
                (409, 983, -64, 13),
                (396, 1054, -79, 8),
                (366, 1087, -89, 0),
            )
            lock(
                "sickle",
                "silk",
                0.98,
                -0.12,
                (204, 587, -34, 2),
                (216, 688, -26, 8),
                (275, 772, -12, 10),
                (364, 847, 0, 11),
                (428, 927, 12, 10),
                (440, 1008, 3, 6),
                (417, 1053, -31, 0),
            )
            lock(
                "thread",
                "silk",
                0.81,
                0.01,
                (204, 659, -51, 2),
                (242, 734, -44, 4),
                (342, 826, -31, 4),
                (394, 905, -38, 3),
                (405, 1005, -34, 1),
                (393, 1034, -47, 0),
            )
            lock(
                "wing",
                "temple",
                0.71,
                -0.32,
                (188, 499, 14, 1),
                (181, 610, 16, 24),
                (207, 705, 21, 26),
                (239, 795, 13, 24),
                (235, 876, 10, 17),
                (212, 923, 2, 9),
                (184, 943, -14, 0),
            )
            lock(
                "quill",
                "temple",
                0.72,
                0.03,
                (167, 515, 36, 1),
                (188, 634, 26, 13),
                (215, 735, 34, 17),
                (256, 824, 40, 13),
                (273, 907, 26, 9),
                (252, 958, 14, 0),
            )
            lock(
                "thorn",
                "temple",
                0.32,
                0.13,
                (177, 497, 32, 1),
                (174, 614, 38, 11),
                (195, 729, 45, 9),
                (212, 808, 52, 6),
                (197, 854, 44, 3),
                (171, 870, 27, 0),
            )
        else:
            lock(
                "wing",
                "temple",
                0.49,
                0.19,
                (186, 497, 7, 1),
                (198, 608, 2, 23),
                (217, 710, -4, 28),
                (232, 802, -18, 23),
                (215, 862, -39, 12),
                (178, 886, -68, 0),
            )
            lock(
                "loop",
                "silk",
                0.46,
                0.37,
                (217, 531, -24, 2),
                (255, 636, -53, 13),
                (307, 705, -84, 12),
                (349, 771, -128, 19),
                (346, 808, -147, 14),
                (313, 844, -157, 8),
                (263, 848, -162, 0),
            )
            lock(
                "swallow",
                "silk",
                0.22,
                0.14,
                (221, 551, -43, 3),
                (233, 651, -73, 32),
                (250, 737, -88, 27),
                (284, 822, -97, 25),
                (293, 876, -94, 17),
                (275, 925, -88, 0),
            )
            lock(
                "split",
                "silk",
                0.37,
                0.41,
                (228, 541, -6, 3),
                (261, 624, -31, 13),
                (297, 730, -29, 13),
                (311, 801, -48, 9),
                (294, 838, -52, 0),
            )
            lock(
                "sickle",
                "silk",
                0.78,
                0.14,
                (232, 517, 6, 4),
                (254, 636, -14, 12),
                (309, 703, -55, 9),
                (378, 769, -91, 7),
                (392, 817, -114, 8),
                (370, 859, -147, 6),
                (332, 875, -152, 0),
            )
            lock(
                "train",
                "silk",
                0.37,
                0.01,
                (201, 536, -14, 1),
                (217, 655, -23, 28),
                (243, 746, -30, 32),
                (313, 831, -39, 22),
                (349, 893, -35, 16),
                (343, 943, -47, 0),
            )
            lock(
                "blade",
                "silk",
                0.9,
                -0.1,
                (208, 568, 4, 1),
                (220, 648, 10, 18),
                (242, 746, 18, 16),
                (304, 814, 15, 12),
                (342, 870, 7, 7),
                (346, 921, -11, 0),
            )
            lock(
                "quill",
                "temple",
                0.67,
                0.15,
                (194, 521, 21, 1),
                (194, 633, 35, 11),
                (216, 740, 42, 10),
                (241, 818, 23, 10),
                (231, 861, 8, 5),
                (202, 879, -15, 0),
            )


def swept_back(hero):
    """Longer and shorter folds catch the light at different heights.
    The ends that cross the tail in projection bend behind its root.
    """

    def lock(name, seed, rim, tilt, *knots):
        if hero:
            knots = [(x - 52 * ease((x - 119) / 148) * ease((y - 520) / 218), y, d, w) for x, y, d, w in knots]
        curl("Mantilla · " + name, 1, knots, seed, "reverse", rim, tilt, False)

    lock(
        "nocturne",
        23,
        0.42,
        0.17,
        (-62, 234, -169, 2),
        (-91, 335, -235, 13),
        (-85, 472, -258, 17),
        (-96, 610, -293, 24),
        (-122, 745, -373, 32),
        (-163, 853, -433, 33),
        (-158, 975, -457, 27),
        (-127, 1054, -442, 13),
        (-71, 1093, -410, 0),
    )
    lock(
        "dusk",
        42,
        0.26,
        0.12,
        (-115, 249, -125, 3),
        (-144, 398, -195, 16),
        (-138, 518, -206, 22),
        (-167, 665, -292, 32),
        (-215, 791, -370, 35),
        (-246, 888, -407, 28),
        (-243, 976, -412, 20),
        (-189, 1057, -388, 0),
    )
    lock(
        "half moon",
        8,
        0.61,
        0.28,
        (-131, 425, -164, 1),
        (-159, 535, -191, 9),
        (-205, 659, -282, 15),
        (-258, 756, -363, 19),
        (-288, 855, -396, 18),
        (-266, 943, -386, 12),
        (-216, 985, -358, 0),
    )
    lock(
        "cascade",
        11,
        0.53,
        0.07,
        (-26, 385, -237, 3),
        (-24, 523, -258, 15),
        (-55, 653, -338, 19),
        (-77, 778, -414, 21),
        (-56, 887, -460, 18),
        (-22, 971, -484, 9),
        (29, 991, -486, 0),
    )
    lock(
        "ripple",
        10,
        0.25,
        -0.11,
        (-4, 238, -184, 1),
        (26, 401, -258, 11),
        (30, 534, -267, 15),
        (18, 644, -332, 16),
        (37, 755, -411, 24),
        (94, 851, -465, 24),
        (135, 934, -485, 18),
        (128, 1006, -476, 9),
        (93, 1042, -443, 0),
    )
    lock(
        "rush",
        3,
        0.43,
        -0.18,
        (161, 338, -127, 1),
        (160, 480, -167, 17),
        (168, 599, -217, 20),
        (201, 693, -277, 28),
        (244, 776, -344, 31),
        (259, 843, -397, 28),
        (245, 908, -424, 23),
        (189, 965, -443, 0),
    )
    lock(
        "quill",
        6,
        0.81,
        -0.21,
        (99, 347, -193, 1),
        (112, 503, -232, 10),
        (121, 628, -281, 16),
        (169, 742, -372, 17),
        (205, 825, -416, 13),
        (201, 899, -458, 8),
        (164, 953, -460, 0),
    )
    lock(
        "arabesque",
        18,
        0.82,
        0.28,
        (-91, 366, -232, 1),
        (-110, 502, -235, 6),
        (-125, 622, -293, 7),
        (-169, 746, -389, 8),
        (-205, 857, -452, 7),
        (-184, 953, -472, 4),
        (-130, 985, -461, 0),
    )
    lock(
        "curl",
        22,
        0.69,
        0.18,
        (-62, 570, -274, 1),
        (-86, 692, -363, 10),
        (-114, 829, -438, 14),
        (-109, 938, -465, 13),
        (-61, 1013, -457, 10),
        (-11, 1029, -425, 0),
    )
    lock(
        "lilac",
        4,
        0.82,
        0.21,
        (36, 509, -233, 1),
        (77, 627, -304, 8),
        (113, 727, -387, 10),
        (165, 808, -442, 13),
        (176, 903, -478, 10),
        (142, 973, -469, 0),
    )
    # Slim catches of light breaking the heavy vertical outline at profile.
    for sign in (-1, 1):

        def arc(name, seed, rim, *knots):
            pts = [(sign * x, y, d, w) for x, y, d, w in knots]
            lock(name, seed + sign, rim, 0.42 * sign, *pts)

        arc(
            "filament",
            13,
            0.88,
            (170, 281, -70, 1),
            (210, 369, -113, 7),
            (222, 498, -109, 9),
            (237, 601, -177, 9),
            (288, 707, -285, 10),
            (304, 791, -339, 10),
            (291, 860, -387, 8),
            (252, 910, -423, 0),
        )
        arc(
            "broken wave",
            16,
            0.62,
            (179, 366, -118, 2),
            (202, 483, -104, 13),
            (203, 589, -137, 15),
            (242, 709, -211, 16),
            (264, 800, -303, 13),
            (249, 899, -398, 10),
            (201, 945, -411, 0),
        )
        arc(
            "wisp",
            21,
            0.89,
            (200, 466, -83, 1),
            (219, 556, -87, 4),
            (251, 679, -112, 7),
            (293, 765, -204, 6),
            (314, 820, -281, 4),
            (292, 863, -327, 0),
        )
        arc(
            "crest",
            32,
            0.55,
            (91, 207, -129, 1),
            (151, 290, -171, 6),
            (184, 399, -179, 8),
            (181, 508, -181, 8),
            (170, 583, -223, 5),
            (183, 633, -253, 0),
        )


def clear_tail():
    """Add an editable displacement to the rest pose, including matching
    contour curves. The source shapes and their animation are left intact.
    """
    from profile_face import data
    from reading_eyes import shape, vertices

    deps = bpy.context.evaluated_depsgraph_get()
    for name in ("03 | Silhouette", "03b | Temple waves", "05 | Fringe"):
        for ob in bpy.data.collections[name].objects:
            if ob.type not in {"MESH", "CURVE"} or ob.hide_render or not ob.data.shape_keys:
                continue
            ev = ob.evaluated_get(deps)
            transform = np.asarray(ev.matrix_world.to_3x3())
            # Evaluated curve.splines are the rest controls even with active
            # shape keys. Recombine the keys so the ink and mesh bow together.
            points = data(ev)
            if ob.type == "CURVE":
                points = data(ob)
                keys = ob.data.shape_keys.key_blocks
                for key in list(keys)[1:]:
                    if not key.mute and key.value:
                        points += key.value * (vertices(key) - vertices(key.relative_key))
            pos = points @ transform.T + 100 * np.array(ev.matrix_world.translation)
            x, d, h = pos.T
            y = 400 - h
            if y.max() < 729:
                continue
            brush = ease((x - 62) / 142) * ease((y - 648) / 337) * ease((459 - d) / 141)
            offset = np.zeros_like(pos)
            offset[:, 0] = -brush * 0.62 * (x - 147)
            offset[:, 1] = brush * (115 + unit((285 - d) / 172) * 57)
            offset[:, 2] = brush * (0.32 * np.maximum(0, y - 750))
            if ob.name.startswith("Satin • left wing"):
                outer = ease((y - 840) / 267)
                offset[:, 1] += 67 * outer
                offset[:, 2] += 86 * outer
            if np.max(offset[:, 1:]) < 0.001:
                continue
            k = shape(ob, "Mantilla · tail clearance", data(ob) + offset @ transform)
            k.value = 1


def painted_material(base):
    """Interpolate signed distances on each lock before clipping. The graphic
    break stays sharp even on the low density rings at the back of the head.
    """
    mat = base.copy()
    mat.name = "Mane · " + base.name
    tree = mat.node_tree
    nodes = tree.nodes
    wire = tree.links.new
    src = next(n for n in nodes if n.type == "VERTEX_COLOR")
    destinations = [link.to_socket for link in src.outputs["Color"].links]

    def node(name, x, y):
        ob = nodes.new("ShaderNode" + name)
        ob.location = x, y
        return ob

    attr = node("VertexColor", -1730, 760)
    attr.layer_name = "Gleam"
    data = node("SeparateXYZ", -1490, 760)
    wire(attr.outputs[0], data.inputs[0])

    def calc(op, x, y, a, b=None):
        ob = node("Math", x, y)
        ob.operation = op
        for i, value in enumerate((a, b)):
            if isinstance(value, float):
                ob.inputs[i].default_value = value
            elif value is not None:
                wire(value, ob.inputs[i])
        return ob.outputs[0]

    # Angular patch, then a fine taper cut into the dark side of the lock.
    block = calc("GREATER_THAN", -1290, 790, data.outputs[0], 0.5)
    block = calc("MULTIPLY", -1070, 790, block, attr.outputs[1])
    distance = calc("SUBTRACT", -1290, 530, data.outputs[1], 0.5)
    distance = calc("ABSOLUTE", -1070, 530, distance)
    line = calc("LESS_THAN", -850, 530, distance, data.outputs[2])
    line = calc("MULTIPLY", -650, 530, line, attr.outputs[1])
    line = calc("MULTIPLY", -450, 530, line, 0.64)
    glaze = node("MixRGB", -460, 885)
    wire(block, glaze.inputs[0])
    wire(src.outputs[0], glaze.inputs[1])
    glaze.inputs[2].default_value = (*studio.lin((149, 119, 158)), 1)
    thread = node("MixRGB", -260, 790)
    wire(line, thread.inputs[0])
    wire(glaze.outputs[0], thread.inputs[1])
    thread.inputs[2].default_value = (*studio.lin((201, 175, 212)), 1)
    for dest in destinations:
        wire(thread.outputs[0], dest)
    return mat


def brush(ob, angles, seed, mat_cache, kind):
    mesh = ob.data
    count = len(mesh.vertices)
    m = len(angles)
    n = count // m
    t = np.linspace(0, 1, n)[:, None]
    u = np.sin(angles)[None, :]
    z = np.cos(angles)[None, :]
    raw = np.empty(count * 3, dtype=np.float32)
    mesh.vertices.foreach_get("co", raw)
    x, d, v = (raw.reshape(n, m, 3) * 100).transpose(2, 0, 1)
    v = 400 - v
    # The source fringe was painted in the head's own upright coordinates.
    x = studio.CENTRE + studio.A * x - studio.B * d
    mask = np.empty((count, 4), dtype=np.float32)
    pigment = mesh.color_attributes["Pigment"]
    pigment.data.foreach_get("color", mask.ravel())
    c = mask[:, :3].reshape(n, m, 3)
    c = np.where(c < 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055) * 255

    f = u - 0.086 * np.sin(6 * t + 0.34 * seed)
    phase = (x - 508) / 83 if kind != "back" else seed * 0.636 + u * 0.7
    # Darken out the original diffuse reflected band, retaining the
    # graduated peach bounce around the tips near the eyes and cheeks.
    dark = tint(np.array((13, 10, 21)), (43, 35, 48), unit(z) ** 0.66)
    dark = tint(dark, (54, 46, 68), unit((0.24 - f) * 2) * 0.19)
    dark = tint(dark, (18, 12, 27), unit((np.abs(f) - 0.58) * 3) * 0.58)
    if kind == "back":
        dark = tint(dark, (53, 45, 67), 0.57)
    c = tint(c, dark, unit((61 - np.abs(v - 353)) / 29) * 0.93)
    if kind == "back":
        c = tint(c, (18, 14, 27), 0.15 * unit((v - 430) / 110))
        c = tint(c, (64, 76, 132), 0.31 * unit((v - 650) / 120) * unit(z))
    if kind == "temple":
        c = tint(c, (21, 15, 34), 0.19 * unit((v - 420) / 50))
    if kind == "lining":
        c = tint(c, (49, 68, 135), unit(z) * 0.59 * ease((v - 460) / 220))
    primary = 0.23 * np.exp(-(((f + 0.66) / 0.12) ** 2)) * ease((v - 361) / 56)
    if kind not in {"back", "lining"}:
        c = tint(c, (151, 125, 171), primary * unit(z))
    c = tint(c, (12, 9, 20), unit((f - 0.48) * 13) * unit((0.61 - f) * 16) * 0.3)
    if ob.name in {"Scythe • near", "Loose line • near", "Loose lock • rim", "Flyaway • silk"}:
        edge = ease((v - 315) / 95) * ease((552 - v) / 102)
        c = tint(c, (168, 150, 205), unit((0.1 - f) * 3) * unit(z * 2) * 0.83 * edge)

    wave = np.sin(phase * 2.9 + 0.74)
    center = 352 + 10 * wave + 4 * np.cos(phase * 5) + 2 * np.sin(seed)
    width = 14 + 3 * np.cos(seed) + 4 * np.sin(phase * 4)
    tooth = 1 - np.abs(((x * 0.026 - 0.002 * v + 0.34 * seed) % 1) * 2 - 1)
    edge = 0.8 * np.sin(phase * 26) + 1.7 * np.cos(phase * 13) + 12 * (tooth - 0.5)
    nick = unit((0.19 - np.abs(f + 0.42)) * 9) * 21 + unit((0.12 - np.abs(f - 0.56)) * 9) * 19
    patch = width - np.abs(v - center + edge - 0.35 * nick) - 0.83 * nick
    if kind == "back":
        patch -= unit(0.5 + 0.5 * np.sin(phase * 6)) * 8
    if kind == "lining":
        patch = np.zeros_like(v) - 22
    arc = f + (0.51 if seed % 3 else -0.39) + 0.15 * np.cos(4 * t + seed)
    taper = unit(1 - np.abs(v - (386 + 25 * np.sin(seed))) / 107)
    gain = (0.25 if kind == "fringe" else 0.14) * unit(z * 2.3) * (0.9 + 0.12 * np.sin(seed))
    if kind == "back":
        taper += 0.57 * unit(1 - np.abs(v - 610) / 142)
    if kind == "fringe":
        gain = gain * (0.78 + 0.18 * np.sin(phase * 4) + 0.16 * np.cos(phase * 13))
    mask[:, :3] = studio.lin(c.reshape(-1, 3))
    pigment.data.foreach_set("color", mask.ravel())
    attr = mesh.color_attributes.new(name="Gleam", type="FLOAT_COLOR", domain="POINT")
    mask[:, 0] = unit(0.5 + patch.ravel() / 70)
    mask[:, 1] = unit(0.5 + arc.ravel() * 0.26)
    mask[:, 2] = (0.005 * taper**1.4).ravel()
    mask[:, 3] = np.broadcast_to(gain, (n, m)).ravel()
    attr.data.foreach_set("color", mask.ravel())
    base = mesh.materials[0]
    if base not in mat_cache:
        mat_cache[base] = painted_material(base)
    mesh.materials[0] = mat_cache[base]


def crown():
    materials = {}
    for name in ("03 | Silhouette", "03b | Temple waves", "04 | Cheek locks", "05 | Fringe"):
        for i, ob in enumerate(bpy.data.collections[name].objects):
            if ob.type != "MESH" or ob.name.startswith(("Crown •", "Mantle • temple lining")):
                continue
            if ob.name.startswith("Mantle •"):
                kind, m, shift = "temple", 32, 0
            elif ob.name.startswith("Mantle "):
                kind, m, shift = "back", 28, 0
            else:
                kind, m, shift = "fringe", 40, -pi / 2
                if ob.name.startswith("Indigo"):
                    kind = "lining"
                elif name.startswith("03"):
                    kind = "temple"
            brush(ob, tau * np.arange(m) / m + shift, i + 3, materials, kind)


def build():
    studio.BONES.update({o.name: o for o in bpy.context.scene.objects if o.type == "EMPTY"})
    studio.section("17b | Tresses · violet light")
    studio.use("Spine · waist")
    for ob in bpy.data.collections["17 | Cascade · mantle & curls"].objects:
        ob.hide_render = True
        ob.hide_set(True)
    clear_tail()
    crown()
    hero = bool(bpy.data.objects["GLM • Head"]["Portrait"])
    swept_back(hero)
    cascade(hero)
