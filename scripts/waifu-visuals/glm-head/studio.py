"""Geometry and cel materials for the GLM maquette. Design units are 1/100 BU."""

from functools import lru_cache
from math import cos, pi, radians, sin

import bpy
import numpy as np

TILT, YAW = radians(16), radians(14)
C, S = cos(TILT), sin(TILT)
A, B = cos(YAW), sin(YAW)
CENTRE = 495
scale = 0.01
ink0 = "#180f20"
COLLECTION = None
BONES = {}
PARTS = {}


def section(name):
    global COLLECTION
    COLLECTION = bpy.data.collections.get(name)
    if not COLLECTION:
        COLLECTION = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(COLLECTION)


def part(name, center=(0, 0, 0), parent=None):
    ob = bpy.data.objects.new(name, None)
    COLLECTION.objects.link(ob)
    ob.empty_display_size = 0.14
    ob.empty_display_type = "PLAIN_AXES"
    ob.location = center
    ob.parent = parent
    BONES[name] = ob
    return ob


def use(name):
    PARTS[COLLECTION.name] = BONES[name]


def link(ob):
    COLLECTION.objects.link(ob)
    parent = PARTS.get(COLLECTION.name)
    if parent:
        ob.parent = parent
        ob.matrix_parent_inverse = parent.matrix_world.inverted()
    return ob


def clamp(f, lo=0.0, hi=1.0):
    return max(lo, min(hi, f))


@lru_cache(None)
def rgb(h):
    return tuple(bytes.fromhex(h.strip("#")[:6]))


def col(h):
    return rgb(h) if isinstance(h, str) else h


def blend(a, b, t):
    x, y, z = col(a)
    i, j, k = col(b)
    t = clamp(t)
    return (x + (i - x) * t, y + (j - y) * t, z + (k - z) * t)


def mix(a, b, t):
    return "#%02x%02x%02x" % tuple(round(clamp(v, 0, 255)) for v in blend(a, b, t))


def lin(a):
    a = np.asarray(a, dtype=np.float32) / 255.0
    return np.where(a > 0.04045, ((a + 0.055) / 1.055) ** 2.4, a / 12.92)


def q(u, v, d):
    # Roll a design point back into the portrait camera's coordinates
    return (517 + C * (u - 500) + S * (v - 400), 400 - S * (u - 500) + C * (v - 400), d)


def upright(x, y, d):
    return (500 + C * (x - 517) - S * (y - 400), 400 + S * (x - 517) + C * (y - 400), d)


def xyz(u, v, d):
    return ((A * (u - CENTRE) - B * d) * scale, (-B * (u - CENTRE) - A * d) * scale, (400 - v) * scale)


def local(x, v, depth):
    return (CENTRE + A * x + B * depth, v, -B * x + A * depth)


def vec(p):
    return xyz(*upright(*p))


@lru_cache(None)
def material(threshold, edge):
    label = "Ink · %.2f · " % threshold + edge if threshold else "Pigment · unlit"
    mat = bpy.data.materials.new(label)
    mat.use_nodes = True
    mat.use_backface_culling = False
    nt = mat.node_tree
    nt.nodes.clear()

    def node(id, x, y):
        a = nt.nodes.new(id)
        a.location = (x, y)
        return a

    src = node("ShaderNodeVertexColor", -410, 350)
    src.layer_name = "Pigment"
    dst = node("ShaderNodeEmission", 120, 290)
    out = node("ShaderNodeOutputMaterial", 360, 290)
    nt.links.new(dst.outputs[0], out.inputs["Surface"])
    if not threshold:
        nt.links.new(src.outputs["Color"], dst.inputs[0])
        return mat
    geometry = node("ShaderNodeNewGeometry", -920, 75)
    dp = node("ShaderNodeVectorMath", -710, 84)
    dp.operation = "DOT_PRODUCT"
    nt.links.new(geometry.outputs["Normal"], dp.inputs[0])
    nt.links.new(geometry.outputs["Incoming"], dp.inputs[1])
    absolute = node("ShaderNodeMath", -500, 76)
    absolute.operation = "ABSOLUTE"
    nt.links.new(dp.outputs["Value"], absolute.inputs[0])
    ramp = node("ShaderNodeMapRange", -300, 90)
    ramp.clamp = True
    ramp.inputs[1].default_value = threshold - 0.018
    ramp.inputs[2].default_value = threshold + 0.018
    nt.links.new(absolute.outputs[0], ramp.inputs[0])
    mx = node("ShaderNodeMixRGB", -97, 300)
    mx.inputs[1].default_value = (*lin(col(edge)), 1)
    nt.links.new(src.outputs[0], mx.inputs[2])
    nt.links.new(ramp.outputs[0], mx.inputs[0])
    nt.links.new(mx.outputs[0], dst.inputs[0])
    return mat


def mesh(name, verts, faces, colors, smooth=True, ink=0.0, edge="#190f22", design=False):
    m = bpy.data.meshes.new(name)
    a = np.asarray(verts, dtype=np.float64)
    x, y, d = a.T
    if design:
        u, v = x - CENTRE, y
    else:
        u = C * (x - 517) - S * (y - 400) + (500 - CENTRE)
        v = S * (x - 517) + C * (y - 400) + 400
    pos = np.column_stack((A * u - B * d, -B * u - A * d, 400 - v)) * scale
    m.from_pydata(pos.tolist(), [], faces, shade_flat=not smooth)
    m.update()
    if isinstance(colors, str) or (
        isinstance(colors, tuple) and len(colors) == 3 and isinstance(colors[0], (int, float))
    ):
        cs = lin(col(colors))
    elif isinstance(colors, np.ndarray):
        cs = lin(colors)
    else:
        cs = lin([col(c) for c in colors])
    vals = np.ones((len(pos), 4), dtype=np.float32)
    vals[:, :3] = cs
    attr = m.color_attributes.new(name="Pigment", type="FLOAT_COLOR", domain="POINT")
    attr.data.foreach_set("color", vals.ravel())
    m.materials.append(material(float(ink), edge))
    ob = bpy.data.objects.new(name, m)
    ob.color = tuple(vals[len(vals) // 2])
    link(ob)
    return ob


def model(name, verts, faces, colors, **opts):
    return mesh(name, verts, faces, colors, design=True, **opts)


def cat(arr, t, closed=False):
    # Cardinal spline. Time parameter follows the artist's knot order.
    n = len(arr)
    t = clamp(t) * (n if closed else n - 1)
    i = min(int(t), n - 1)
    t -= i
    a, b, c, d = (arr[k % n if closed else max(0, min(k, n - 1))] for k in (i - 1, i, i + 1, i + 2))
    return tuple(
        0.5 * (2 * y + (z - x) * t + (2 * x - 5 * y + 4 * z - w) * t * t + (3 * (y - z) + w - x) * t * t * t)
        for x, y, z, w in zip(a, b, c, d)
    )


def line(name, points, radius, color):
    if len(points) < 2:
        return
    width = radius if hasattr(radius, "__len__") else [radius] * len(points)
    controls = [(*p, r) for p, r in zip(points, width)]
    n = (len(points) - 1) * (4 if len(points) < 75 else 1)
    pts = [cat(controls, i / n) for i in range(n + 1)]
    cv = bpy.data.curves.new(name, type="CURVE")
    cv.dimensions = "3D"
    cv.resolution_u = 1
    cv.bevel_depth = scale
    cv.bevel_resolution = 2
    cv.use_fill_caps = True
    spline = cv.splines.new("POLY")
    spline.points.add(n)
    for pt, coords in zip(spline.points, pts):
        pt.co = (*vec(coords[:3]), 1)
        pt.radius = max(0.01, coords[3])
    cv.materials.append(solid(color))
    obj = bpy.data.objects.new(name, cv)
    obj.color = (*lin(col(color)), 1)
    link(obj)
    return obj


@lru_cache(None)
def solid(color):
    mat = bpy.data.materials.new("Line · " + str(color))
    mat.use_nodes = True
    rgb = (*lin(col(color)), 1)
    mat.diffuse_color = rgb
    nodes = mat.node_tree.nodes
    nodes.clear()
    s = nodes.new("ShaderNodeEmission")
    s.inputs[0].default_value = rgb
    out = nodes.new("ShaderNodeOutputMaterial")
    out.location = (230, 0)
    mat.node_tree.links.new(s.outputs[0], out.inputs[0])
    return mat


def stroke(name, points, radius, color):
    return line(name, [q(*p) for p in points], radius, color)


def quads(n, m, wrap=False, flip=False):
    f = []
    for j in range(n - 1):
        k = j * m
        for i in range(m if wrap else m - 1):
            a = k + i
            b = k + (i + 1) % m
            f.append((a, b, b + m, a + m) if not flip else (a, a + m, b + m, b))
    return f


def ball(name, center, radii, color):
    x, y, z = center
    rx, ry, rz = radii
    verts = []
    for j in range(21):
        t = (j / 20 - 0.5) * pi
        for i in range(32):
            a = i / 32 * 2 * pi
            verts.append((x + rx * cos(a) * cos(t), y + ry * sin(a) * cos(t), z + rz * sin(t)))
    return mesh(name, verts, quads(21, 32, True, True), color)


def palette(stops, t):
    if t <= stops[0][0]:
        return col(stops[0][1])
    for (a, c), (b, d) in zip(stops, stops[1:]):
        if t <= b:
            return blend(c, d, (t - a) / (b - a))
    return col(stops[-1][1])


def interpolate(rows, v):
    if v <= rows[0][0]:
        return rows[0][1:]
    for j in range(1, len(rows)):
        if v <= rows[j][0]:
            a, b, c, d = rows[max(0, j - 2)], rows[j - 1], rows[j], rows[min(len(rows) - 1, j + 1)]
            h = c[0] - b[0]
            t = (v - b[0]) / h
            u = t * t * (3 - 2 * t)
            return tuple(
                b[k]
                + u * (c[k] - b[k])
                + h
                * t
                * (1 - t)
                * ((1 - t) * (c[k] - a[k]) / (c[0] - a[0]) - t * (d[k] - b[k]) / (d[0] - b[0]))
                for k in range(1, len(b))
            )
    return rows[-1][1:]


def wrapline(name, pts, radius, color, f, steps=6):
    width = radius if hasattr(radius, "__len__") else [radius] * len(pts)
    knots = [(*p, w) for p, w in zip(pts, width)]
    n = (len(pts) - 1) * steps
    points = []
    r = []
    for i in range(n + 1):
        u, v, b = cat(knots, i / n)
        points.append((u, v, f(u, v)))
        r.append(b)
    return stroke(name, points, r, color)
