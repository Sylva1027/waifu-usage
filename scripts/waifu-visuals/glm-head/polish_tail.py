"""Retouch the weighted GLM brush in place, leaving its ten FK joints intact.

Profile stations specify the two sweep rails and the thickness of the brush.
Positive width is the convex outside of the curl. Every outer wisp uses the
same coordinates so its roots and pigment follow the coat under deformation.
"""

from math import sin, cos, tau, radians
from functools import lru_cache
import bpy
import numpy as np
import studio
from full_tail import frame
from studio import interpolate

# Anatomical frame to the quarter turn of the design sheet; only used while
# sculpting the rest pose. The finished mesh doesn't depend on the camera.
az, el = radians(18), radians(6)
basis = np.array(
    [
        (cos(az), 0, -sin(az)),
        (sin(az) * sin(el), cos(el), cos(az) * sin(el)),
        (sin(az) * cos(el), -sin(el), cos(az) * cos(el)),
    ]
)
origin = np.array([0.0, 724, 0])
# parameter, outer x and v, inner x and v, centre depth, depth radius.
rails = [
    (0.2, 157, 900, 153, 1042, -295, 65),
    (0.25, 184, 940, 197, 1060, -281, 75),
    (0.30, 197, 957, 233, 1068, -261, 82),
    (0.35, 230, 918, 260, 1065, -229, 87),
    (0.40, 279, 901, 281, 1066, -186, 91),
    (0.45, 326, 895, 296, 1074, -143, 93),
    (0.50, 393, 898, 303, 1085, -78, 100),
    (0.55, 448, 945, 300, 1105, -8, 110),
    (0.60, 486, 1003, 287, 1126, 52, 115),
    (0.65, 502, 1066, 259, 1147, 104, 128),
    (0.70, 498, 1134, 229, 1171, 147, 136),
    (0.75, 479, 1197, 211, 1205, 174, 127),
    (0.80, 437, 1251, 196, 1253, 200, 111),
    (0.85, 370, 1285, 190, 1297, 214, 87),
    (0.90, 284, 1307, 188, 1327, 220, 54),
    (0.95, 222, 1331, 193, 1350, 225, 21),
    (0.977, 214, 1352, 205, 1361, 227, 8),
    (1.0, 222, 1366, 222, 1366, 229, 0.45),
]


def smooth(t):
    u = np.clip(t, 0, 1)
    return u * u * (3 - 2 * u)


@lru_cache(None)
def span(t):
    if t <= 0.39 or t >= 0.97:
        p, r, e, u, z = frame(float(t))
        p = (p - origin) @ basis.T + origin
        u, v = (r * u) @ basis.T, (r * z) @ basis.T
        if t <= 0.2:
            return p, u, v
    x, y, q, w, d, h = interpolate(rails, t)
    mid = np.array([0.5 * (x + q), 0.5 * (y + w), d])
    width = np.array([0.5 * (x - q), 0.5 * (y - w), 0])
    dx, dy = interpolate(
        [
            (0.20, 47, 1),
            (0.40, 50, 3),
            (0.49, 37, 37),
            (0.55, 14, 52),
            (0.61, -6, 53),
            (0.68, -15, 37),
            (0.76, -13, 17),
            (0.83, -6, 3),
            (0.93, -2, 1),
            (1, 0, 0),
        ],
        t,
    )
    depth = np.array([dx, dy, -h])
    if t <= 0.39:
        a = smooth((t - 0.2) / 0.16)
        # As the root leaves the small of the back, rotate the loft into
        # the arc of the sweep without an abrupt twist.
        b = smooth((t - 0.22) / 0.17)
        mid = (1 - a) * p + a * mid
        width = width * b + u * (1 - b)
        depth = depth * b + v * (1 - b)
    if t >= 0.97:
        a = smooth((t - 0.99) / 0.01)
        mid = mid * (1 - a) + a * p
        width = width * (1 - a) + a * u
        depth = depth * (1 - a) + a * v
    return mid, width, depth


def neutral(pts):
    x, v, d = ((pts - origin) @ basis + origin).T
    return np.column_stack((x, -d, 400 - v)) * 0.01


# The two halves share a wrapped coat map. The colour break, high lights and
# split tips are Bezier envelopes in coat space, independent of tessellation.
def pattern():
    w, h = 1536, 2048
    x = (np.arange(w, dtype=np.float32) + 0.5) / 2
    y = (np.arange(h, dtype=np.float32)[:, None] + 0.5) / 2

    def shape(start, *segs):
        q = np.array(start)
        mask = np.zeros((h, w), bool)
        t = np.linspace(0, 1, 65)[:, None]
        for s in (*segs, start):
            if len(s) == 2:
                path = np.array([q, s])
            else:
                a, b, c = np.array(s).reshape(3, 2)
                path = (1 - t) ** 3 * q + 3 * t * (1 - t) ** 2 * a + 3 * t**2 * (1 - t) * b + t**3 * c
            q = path[-1]
            for (ax, ay), (bx, by) in zip(path, path[1:]):
                lo, hi = np.clip(np.ceil(np.sort([ay, by]) * 2 - 0.5).astype(int), 0, h)
                if hi > lo:
                    mask[lo:hi] ^= x < ax + (y[lo:hi] - ay) * (bx - ax) / (by - ay)
        return mask

    def wash(a, b, u):
        return (
            np.array(studio.rgb(a), np.float32)
            + (np.array(studio.rgb(b), np.float32) - studio.rgb(a)) * np.clip(u, 0, 1)[..., None]
        )

    def lay(mask, color, alpha=1.0):
        v = np.array(studio.rgb(color), np.float32) if isinstance(color, str) else color[mask]
        paint[mask] += (v - paint[mask]) * alpha

    paint = wash("241e30", "4f465f", np.exp(-(((x - 351) / 241) ** 2) - ((y - 130) / 198) ** 2))
    lay(
        shape(
            (50, 218),
            (138, 129, 187, 100, 283, 86),
            (260, 91, 205, 113, 179, 150),
            (214, 130, 307, 124, 354, 150),
            (308, 143, 253, 179, 223, 197),
            (280, 169, 370, 167, 429, 218),
            (396, 207, 354, 212, 318, 216),
            (367, 222, 402, 243, 420, 264),
            (330, 210, 258, 232, 227, 239),
            (314, 243, 364, 281, 376, 381),
            (356, 338, 323, 314, 293, 302),
            (342, 334, 314, 408, 280, 452),
            (307, 383, 281, 354, 270, 344),
            (307, 459, 188, 491, 110, 683),
            (-70, 609),
            (-80, 237),
        ),
        "191424",
        0.70,
    )
    lay(
        shape(
            (766, 148),
            (451, 48),
            (310, 119),
            (390, 106, 473, 169, 511, 217),
            (495, 200, 451, 176, 437, 173),
            (490, 204, 525, 286, 529, 382),
            (543, 334, 518, 244, 494, 216),
            (566, 296, 567, 397, 566, 474),
            (745, 535),
        ),
        "211b2e",
        0.74,
    )
    lay(
        shape(
            (306, 212),
            (388, 206, 450, 243, 481, 332),
            (478, 319, 434, 287, 424, 277),
            (440, 301, 455, 325, 453, 349),
            (433, 301, 385, 254, 348, 239),
            (363, 259, 385, 303, 375, 372),
            (363, 288, 304, 235, 231, 238),
        ),
        "85748e",
        0.38,
    )
    lay(
        shape(
            (176, 542),
            (233, 483, 256, 423, 250, 361),
            (280, 389, 258, 455, 250, 482),
            (287, 448, 320, 404, 330, 351),
            (347, 381, 350, 428, 318, 491),
            (359, 455, 411, 405, 428, 337),
            (456, 399, 442, 451, 428, 479),
            (467, 456, 487, 412, 484, 375),
            (545, 493, 410, 613, 275, 661),
            (69, 623),
        ),
        "8e7b96",
        0.30,
    )
    lay(
        shape(
            (7, 170),
            (225, -26, 411, 18, 556, 123),
            (487, 101, 414, 71, 330, 109),
            (375, 107, 438, 129, 485, 171),
            (373, 105, 284, 103, 197, 150),
            (217, 129, 259, 107, 278, 100),
            (184, 101, 117, 149, 54, 220),
        ),
        "ae9eba",
        0.31,
    )
    lay(
        shape(
            (35, 193),
            (64, 55, 256, -4, 381, 42),
            (309, 54, 212, 73, 141, 141),
            (148, 128, 161, 113, 175, 104),
            (118, 140, 90, 183, 73, 220),
        ),
        "efeaff",
        0.74,
    )
    lay(shape((214, 93), (425, 3, 522, 103, 565, 136), (481, 104, 390, 64, 214, 93)), "e5dfff", 0.58)
    lay(
        shape(
            (473, 132),
            (632, 177, 652, 287, 677, 385),
            (637, 269, 563, 206, 526, 178),
            (554, 189, 577, 206, 590, 211),
            (564, 181, 526, 146, 473, 132),
        ),
        "8e83a7",
        0.62,
    )
    pearl = shape(
        (-10, 653),
        (145, 594, 223, 560, 293, 504),
        (285, 518, 268, 541, 255, 553),
        (308, 524, 336, 499, 354, 467),
        (354, 509, 345, 545, 315, 574),
        (370, 549, 414, 515, 432, 484),
        (429, 499, 422, 516, 413, 532),
        (456, 493, 474, 455, 485, 407),
        (492, 434, 495, 472, 487, 497),
        (507, 469, 514, 428, 514, 394),
        (522, 419, 527, 443, 526, 470),
        (531, 450, 531, 435, 532, 431),
        (539, 449, 539, 473, 534, 493),
        (550, 471, 569, 429, 569, 394),
        (584, 421, 594, 459, 595, 488),
        (612, 442, 603, 385, 587, 359),
        (601, 361, 610, 372, 615, 387),
        (613, 342, 604, 336, 591, 317),
        (645, 357, 706, 481, 770, 494),
        (770, 1025),
        (-10, 1025),
    )
    lay(pearl, wash("fff7fc", "baabc8", 0.94 * ((x - 207) / 465) ** 2 + ((y - 701) / 340) ** 2))
    lay(
        shape(
            (139, 613),
            (240, 561, 294, 566, 331, 525),
            (328, 551, 310, 583, 277, 608),
            (357, 563, 392, 568, 418, 525),
            (418, 551, 399, 589, 378, 618),
            (432, 583, 450, 562, 476, 522),
            (464, 591, 436, 664, 386, 703),
            (455, 667, 515, 613, 534, 525),
            (532, 648, 480, 700, 436, 742),
            (452, 732, 480, 715, 492, 701),
            (432, 768, 359, 811, 253, 828),
            (308, 799, 373, 747, 411, 705),
            (341, 741, 265, 736, 230, 759),
            (237, 748, 280, 727, 297, 719),
            (272, 727, 243, 737, 219, 751),
            (233, 719, 255, 693, 284, 670),
            (240, 681, 185, 713, 157, 751),
            (161, 704, 177, 661, 202, 642),
            (146, 677, 108, 732, 72, 813),
            (71, 656),
        )
        & pearl,
        "fff9fe",
        0.89,
    )
    lay(
        shape(
            (85, 628),
            (210, 586, 272, 555, 297, 494),
            (357, 475),
            (250, 645),
            (216, 650),
            (239, 598, 277, 569, 289, 538),
            (222, 582, 138, 578, 85, 628),
        )
        & pearl,
        "fffaff",
        0.60,
    )
    lay(
        shape(
            (477, 781),
            (539, 709, 535, 614, 539, 579),
            (551, 551, 577, 513, 579, 469),
            (599, 607, 565, 761, 418, 862),
            (448, 840, 482, 791, 488, 766),
        ),
        "fffaff",
        0.68,
    )
    lay(
        shape(
            (99, 969),
            (108, 821, 159, 751, 238, 726),
            (170, 779, 175, 845, 173, 873),
            (201, 843, 280, 849, 391, 789),
            (326, 872, 252, 902, 251, 1010),
        ),
        "c1aec9",
        0.43,
    )
    lay(
        shape(
            (595, 752),
            (627, 652, 617, 501, 618, 432),
            (662, 512, 630, 667, 634, 693),
            (644, 627, 664, 517, 626, 354),
            (764, 434),
            (735, 831),
        ),
        "867699",
        0.45,
    )
    img = bpy.data.images.new("Brush · moonlit silver fox", width=w, height=h, alpha=False)
    rgba = np.ones((h, w, 4), np.float32)
    rgba[:, :, :3] = paint[::-1] / 255
    img.pixels.foreach_set(rgba.ravel())
    img.pack()
    return img


def brush_material(img, edge):
    mat = studio.material(edge, "#392743").copy()
    mat.name = f"Brush · moonlight {edge}"
    tree = mat.node_tree
    src = next(n for n in tree.nodes if n.type == "VERTEX_COLOR")
    target = src.outputs[0].links[0].to_socket
    tex = tree.nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.extension = "EXTEND"
    tex.location = (-980, 850)
    mx = tree.nodes.new("ShaderNodeMixRGB")
    mx.blend_type = "MULTIPLY"
    mx.inputs[0].default_value = 1
    mx.location = (-415, 790)
    rim = tree.nodes.new("ShaderNodeTexImage")
    rim.image = img
    rim.extension = "EXTEND"
    rim.location = (-1000, 1250)
    coords = tree.nodes.new("ShaderNodeUVMap")
    coords.uv_map = "Crest"
    coords.location = (-1260, 1230)
    bridge = tree.nodes.new("ShaderNodeMixRGB")
    bridge.location = (-625, 910)
    tree.links.new(coords.outputs[0], rim.inputs[0])
    tree.links.new(src.outputs[1], bridge.inputs[0])
    tree.links.new(tex.outputs[0], bridge.inputs[1])
    tree.links.new(rim.outputs[0], bridge.inputs[2])
    tree.links.new(bridge.outputs[0], mx.inputs[1])
    tree.links.new(src.outputs[0], mx.inputs[2])
    tree.links.new(mx.outputs[0], target)
    return mat


def write(ob, pts, t, a, mat, accent=0, crest=False):
    mesh = ob.data
    mesh.vertices.foreach_set("co", np.ascontiguousarray(neutral(pts).ravel(), dtype=np.float32))
    x, v, d = pts.T
    # Keep the undercoat colour continuous over the roots of the wisps.
    if np.ndim(accent) and not crest:
        hull = sample(t, a)
        x = 0.74 * hull[:, 0] + 0.26 * x
        v = 0.74 * hull[:, 1] + 0.26 * v
    u = (x - 167) / (0.512 * 768)
    r = (v - 859) / (0.52 * 1024)
    # Carry the pattern around the short axis and wrap the roots in black.
    root = smooth((0.41 - t) / 0.16)
    u = np.clip(u + 0.018 * np.sin(a) * np.sin(a + 8 * t), 0.015, 0.99)
    r = np.clip(r, 0.018, 0.99)
    u = u * (1 - root) + 0.04 * root
    r = r * (1 - root) + 0.34 * root
    uv = np.column_stack([u, 1 - r])
    layer = mesh.uv_layers.get("Swirl") or mesh.uv_layers.new(name="Swirl")

    ids = np.empty(len(mesh.loops), np.int32)
    mesh.loops.foreach_get("vertex_index", ids)
    layer.data.foreach_set("uv", np.ascontiguousarray(uv[ids], np.float32).ravel())
    # A second chart wraps over the convex crest, where a single UV
    # chart would flatten the values into mirrored, stretched bands.
    ru = np.clip(0.53 + 0.002 * (d - 100) - 0.0016 * (v - 1066), 0.015, 0.98)
    rv = np.clip(0.368 + 0.00077 * (d - 100) + 0.00182 * (v - 1066), 0.085, 0.96)
    outer = mesh.uv_layers.get("Crest") or mesh.uv_layers.new(name="Crest")
    outer.data.foreach_set("uv", np.ascontiguousarray(np.column_stack((ru, 1 - rv))[ids], np.float32).ravel())
    layer.active_render = True
    # Blue-violet bounce along the rim. Vary strength over the depth and
    # introduce a few shallow longitudinal troughs in the coat.
    seam = np.sin(a * 9 + t * 13) * 0.025 + np.sin(a * 17 - t * 6) * 0.011
    shade = 0.99 + seam + accent - 0.105 * np.cos(a) ** 8 - 0.135 * root - 0.08 * smooth(np.sin(a))
    colors = np.ones((len(pts), 4), np.float32)
    colors[:, :3] = studio.lin(np.clip(shade[:, None] * [255, 254, 256], 0, 255))
    colors[:, 3] = smooth((x - 429) / 48) * smooth((v - 939) / 105) * (1 - smooth((d - 151) / 58))
    mesh.color_attributes["Pigment"].data.foreach_set("color", colors.ravel())
    mesh.materials[0] = mat
    mesh.update()


def sample(t, a, radius=1):
    mid, u, z = np.array([span(s) for s in t]).transpose(1, 0, 2)
    return mid + np.asarray(radius).reshape(-1, 1) * (u * np.cos(a[:, None]) + z * np.sin(a[:, None]))


# From/to stations, azimuth around the sweep in degrees, half-width,
# radial throw and turn. Each crest breaks the contour at a different
# point, avoiding repeated rows of pointed cylinders.
silk = [
    (0.21, 0.39, 31, 24, 13, 22),
    (0.22, 0.428, 83, 30, 21, -15),
    (0.25, 0.43, 153, 24, 12, 25),
    (0.27, 0.426, 230, 27, 12, 10),
    (0.27, 0.46, 300, 32, 19, 15),
    (0.325, 0.465, 1, 32, 19, -9),
    (0.34, 0.51, 39, 45, 24, 11),
    (0.335, 0.506, 76, 34, 16, 16),
    (0.35, 0.56, 107, 37, 20, -20),
    (0.37, 0.535, 152, 29, 13, -14),
    (0.35, 0.51, 225, 34, 8, -20),
    (0.35, 0.545, 266, 41, 16, 12),
    (0.38, 0.523, 311, 35, 7, 23),
    (0.419, 0.557, 2, 35, 18, 11),
    (0.469, 0.64, 37, 38, 14, 21),
    (0.46, 0.61, 61, 46, 23, 12),
    (0.481, 0.662, 97, 43, 26, 23),
    (0.51, 0.682, 128, 36, 10, -21),
    (0.516, 0.659, 156, 43, 9, -22),
    (0.46, 0.612, 196, 34, 11, -15),
    (0.47, 0.639, 239, 36, 9, -22),
    (0.5, 0.64, 276, 35, 9, -23),
    (0.53, 0.681, 305, 42, 9, -24),
    (0.535, 0.631, 351, 35, 15, -17),
]
frost = [
    (0.602, 0.737, 4, 35, 10, -7),
    (0.615, 0.79, 34, 49, 19, -31),
    (0.62, 0.792, 78, 46, 26, -24),
    (0.62, 0.805, 126, 45, 13, -24),
    (0.646, 0.736, 179, 44, 17, 11),
    (0.648, 0.797, 223, 45, 8, 16),
    (0.656, 0.818, 267, 48, 11, 26),
    (0.637, 0.805, 321, 40, 10, 15),
    (0.666, 0.819, 359, 41, 18, -8),
    (0.718, 0.864, 4, 43, 22, 19),
    (0.777, 0.89, 19, 36, 18, -20),
    (0.757, 0.932, 131, 36, 21, -30),
    (0.704, 0.837, 181, 40, 22, -7),
    (0.766, 0.946, 186, 25, 20, 17),
    (0.756, 0.903, 311, 43, 24, 24),
]


# Gestural locks get a distinct crest and tip in the 3-D rest pose. Vary
# their depth too, so the same flicks remain legible around the silhouette.
# (crest xyz, tip xyz, crest radius, depth radius)
crests = {
    ("silk", 5): ((287, 891, -193), (348, 882, -119), 15, 38),
    ("silk", 13): ((412, 909, -75), (464, 932, -9), 24, 40),
    ("silk", 23): ((481, 995, 44), (512, 1050, 88), 20, 38),
    ("frost", 0): ((497, 1112, 148), (503, 1169, 167), 16, 33),
    ("frost", 8): ((473, 1193, 198), (460, 1249, 210), 24, 45),
    ("frost", 9): ((418, 1246, 216), (383, 1297, 234), 27, 45),
    ("frost", 10): ((366, 1270, 162), (298, 1314, 164), 19, 37),
    ("frost", 4): ((246, 1168, 187), (187, 1186, 210), 18, 31),
    ("frost", 12): ((209, 1212, 204), (174, 1266, 233), 19, 35),
    ("frost", 13): ((193, 1281, 223), (183, 1336, 242), 18, 32),
    ("frost", 14): ((356, 1266, 259), (293, 1318, 277), 25, 47),
}


def crest_points(crest, t, theta, f, b):
    start = sample(np.array([t]), np.array([radians(theta)]), 0.65)[0]
    mid, tip, w, h = crest
    mid, tip = np.array(mid), np.array(tip)
    handle = 2 * mid - 0.5 * (start + tip)
    k = f[:, None]
    p = (1 - k) ** 2 * start + 2 * (1 - k) * k * handle + k * k * tip
    velocity = 2 * (1 - k) * (handle - start) + 2 * k * (tip - handle)
    cross = np.column_stack((velocity[:, 1], -velocity[:, 0], np.zeros_like(f)))
    cross /= np.linalg.norm(cross, axis=1)[:, None]
    deep = np.cross(cross, velocity)
    deep /= np.linalg.norm(deep, axis=1)[:, None]
    pinch = (0.74 + 0.40 * np.sin(np.pi * f)) * np.maximum(0.001, 1 - f**2) ** 1.18
    return p + (h * np.sin(b) * pinch)[:, None] * deep + (w * np.cos(b) * pinch)[:, None] * cross


def lock(ob, data, mat, crest):
    start, end, theta, width, lift, twist = data
    n, m = 33, 20
    t = np.linspace(start, end, n)
    f, b = np.meshgrid(np.linspace(0, 1, n), np.arange(m) * tau / m, indexing="ij")
    f, b = f.ravel(), b.ravel()
    ss = np.repeat(t, m)
    # Arc out from within the brush and pinch in toward the tip.
    shape = (0.24 + 0.76 * np.sin(np.pi * f) ** 0.65) * np.maximum(0.003, 1 - f**4) ** 0.65
    radius = np.array([np.linalg.norm(span(s)[1]) for s in ss])
    section = width * shape / np.maximum(50, radius)
    a = radians(theta) + radians(twist) * (f - 1) + section * np.sin(b)
    large = abs(cos(radians(theta))) > 0.88
    throw = lift * (1 if large else 0.6)

    r = (
        0.795
        + 0.184 * smooth(f / 0.61)
        + throw * (f**2) / np.maximum(36, radius)
        + (0.41 if large else 0.18) * section * np.cos(b)
    )
    pts = crest_points(crest, start, theta, f, b) if crest else sample(ss, a, r)
    write(ob, pts, ss, a, mat, 0.077 * np.cos(b) - 0.046 - 0.042 * np.sin(b), bool(crest))
    # Retain attachment to the existing FK rig. Re-evaluate the weights
    # of each ring at its new position along the chain.
    for group in ob.vertex_groups:
        group.remove(list(range(n * m)))
    for i, k in enumerate(np.clip(10 * t - 0.5, 0, 9)):
        ring = list(range(i * m, i * m + m))
        j = int(k)
        alpha = smooth(k - j)
        ob.vertex_groups[j].add(ring, 1 - alpha, "REPLACE")
        if alpha > 0:
            ob.vertex_groups[j + 1].add(ring, alpha, "REPLACE")


def build():
    obs = bpy.data.objects
    body = obs["Brush · sable and pearl"]
    n, m = 255, 328
    t, a = np.meshgrid(np.linspace(0, 1, n), np.arange(m) * tau / m, indexing="ij")
    t, a = t.ravel(), a.ravel()
    p = sample(t, a)
    img = pattern()
    write(body, p, t, a, brush_material(img, 0.125))

    mat = brush_material(img, 0)
    for family, data in (("silk", silk), ("frost", frost)):
        locks = sorted((o for o in obs if o.name.startswith(f"Brush · {family}")), key=lambda o: o.name)
        for i, (ob, params) in enumerate(zip(locks, data, strict=True)):
            lock(ob, params, mat, crests.get((family, i)))
