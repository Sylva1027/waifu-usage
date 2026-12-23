"""Double bells, cloisonné clasp and ribbon fan for the GLM sleep mask.

Positions are control points in studio's reference-camera coordinates. The
third coordinate is depth in the same units as the two orthographic axes.
Everything here, including the slots in the bells, is modelled geometry.
"""

from math import acos, asin, cos, exp, hypot, pi, sin, sqrt

import bpy
from studio import ball, col, lin, line, mesh, mix

INK = "#090610"


def _add(p, q, scale=1):
    return tuple(a + b * scale for a, b in zip(p, q))


def _toward(p, q, t):
    return tuple(a * (1 - t) + b * t for a, b in zip(p, q))


def _unit(p):
    return tuple(v / hypot(*p) for v in p)


def _cross(p, q):
    x, y, z = p
    u, v, w = q
    return (y * w - z * v, z * u - x * w, x * v - y * u)


def _bezier(controls, t):
    row = controls
    while len(row) > 1:
        row = [_toward(p, q, t) for p, q in zip(row, row[1:])]
    return row[0]


def _ramp(stops, t):
    lo, left = stops[0]
    for hi, right in stops[1:]:
        if t <= hi:
            return mix(left, right, (t - lo) / (hi - lo))
        lo, left = hi, right
    return left


def _grid(name, rows, cols, sample, wrap_x=False, wrap_y=False, **kwargs):
    """Loft coloured cross sections, with shared seam vertices on closed sweeps."""
    verts, faces, colors = [], [], []
    h, w = len(rows), len(cols)
    for y in rows:
        for x in cols:
            pos, color = sample(y, x)
            verts.append(pos)
            colors.append(color)
    for j in range(h if wrap_y else h - 1):
        a, b = j * w, (j + 1) % h * w
        for i in range(w if wrap_x else w - 1):
            k = (i + 1) % w
            faces.append((a + i, b + i, b + k, a + k))
    return mesh(name, verts, faces, colors, **kwargs)


def _sweep(name, path, radius, color, sides=8, **kwargs):
    """Tubular wire, piping or cord with a variable cross-section."""
    frames = []
    for i, p in enumerate(path):
        tangent = _unit(_add(path[min(i + 1, len(path) - 1)], path[max(0, i - 1)], -1))
        normal = _unit(_cross((0, 0, 1), tangent))
        frames.append((normal, _cross(tangent, normal)))

    def ring(i, j):
        theta = 2 * pi * j / sides
        u, v = frames[i]
        n = _add(tuple(cos(theta) * x for x in u), v, sin(theta))
        r = radius if isinstance(radius, (float, int)) else radius[i]
        shade = color if isinstance(color, str) else color(i / (len(path) - 1), n)
        return _add(path[i], n, r), shade

    _grid(name, range(len(path)), range(sides), ring, wrap_x=True, **kwargs)


# Sharp, painted light islands separated by softer bands of lavender bounce.
_SILVER = (
    (0, "#63516a"),
    (0.25, "#706078"),
    (0.46, "#948299"),
    (0.60, "#b6a6b7"),
    (0.71, "#cfc0cb"),
    (0.84, "#f1dfe4"),
    (0.96, "#fffafd"),
    (1.0, "#ffffff"),
)


def _silver(n, neck=False):
    x, y, z = n
    facing = abs(z)
    dy = y + (0.568 if neck else 0.012)
    dx = x - (0.101 if neck else 0.071)
    r2 = dx * dx + dy * dy + 0.18 * (facing - (0.81 if neck else 1)) ** 2
    shine = 0.88 * exp(-3.8 * r2) + 0.08 * (x + 0.55)
    if neck:
        shine += 0.27 * exp(-34 * r2)
        if r2 > 0.048:
            shine -= 0.078
        if r2 < 0.043:
            shine = 1.0
    else:
        shine += 0.11 * exp(-35 * r2) - 0.064
        if r2 > 0.26:
            shine -= 0.13
        shine += 0.16 * max(0, x - 0.15)
        shine += 0.23 * max(0, min(1, (-dy - 0.015) * 12))
    if shine < 0.26:
        shine -= 0.045
    color = _ramp(_SILVER, shine)
    if facing < 0.57:
        color = mix(color, "#aa93a9", (0.57 - facing) * 2.15)
        color = mix(color, "#fff8ff", min((0.46 - facing) * 2.0, (facing - 0.17) * 3.0))
    return color


def _polish(ob, weights, band=False):
    """Paired studio reflections follow the camera, rather than drawing a
    bright vertical stripe down the shell each time it turns to profile."""
    layer = ob.data.attributes.new(name="Stamp", type="FLOAT", domain="POINT")
    layer.data.foreach_set("value", weights)
    label = "Suzune · " + ("rolled silver" if band else "pearl silver")
    if label in bpy.data.materials:
        ob.data.materials[0] = bpy.data.materials[label]
        return

    mat = bpy.data.materials.new(label)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    wire = nt.links.new

    def node(kind, x, y, title):
        s = nt.nodes.new("ShaderNode" + kind)
        s.label = title
        s.location = x, y
        return s

    def rgba(code):
        return (*lin(col(code)), 1)

    def grade(src, entries, x, y, title):
        ramp = node("ValToRGB", x, y, title)
        elements = ramp.color_ramp.elements
        for i, (pos, color) in enumerate(entries):
            stop = elements[i] if i < 2 else elements.new(pos)
            stop.position = pos
            stop.color = rgba(color)
        wire(src, ramp.inputs[0])
        return ramp.outputs["Color"]

    def blend(mask, left, right, x, y, title):
        cross = node("MixRGB", x, y, title)
        if isinstance(mask, float):
            cross.inputs[0].default_value = mask
        else:
            wire(mask, cross.inputs[0])
        if isinstance(left, str):
            cross.inputs[1].default_value = rgba(left)
        else:
            wire(left, cross.inputs[1])
        wire(right, cross.inputs[2])
        return cross.outputs[0]

    geo = node("NewGeometry", -1260, 0, "Surface")
    local = node("VectorTransform", -1070, 0, "Orthographic camera")
    local.vector_type = "NORMAL"
    local.convert_from, local.convert_to = "WORLD", "CAMERA"
    wire(geo.outputs["Normal"], local.inputs["Vector"])

    # Cycles' camera Z points in the viewing direction. Normalising just
    # its sign also keeps Eevee's material preview correctly illuminated.
    local.location.x -= 480
    geo.location.x -= 480
    axis = node("SeparateXYZ", -1370, 8, "Tilt")
    wire(local.outputs[0], axis.inputs[0])
    sign = node("Math", -1195, -104, "Facing")
    sign.operation = "ABSOLUTE"
    wire(axis.outputs["Z"], sign.inputs[0])
    facing = node("CombineXYZ", -1018, 106, "View normal")
    for axis_name in ("X", "Y"):
        wire(axis.outputs[axis_name], facing.inputs[axis_name])
    wire(sign.outputs[0], facing.inputs["Z"])

    def dot(direction, y):
        value = node("VectorMath", -870, y, "Softbox")
        value.operation = "DOT_PRODUCT"
        wire(facing.outputs[0], value.inputs[0])
        value.inputs[1].default_value = _unit(direction)
        return value.outputs["Value"]

    stamp = node("Attribute", -610, 483, "Pressed metal")
    stamp.attribute_name = "Stamp"
    lit_side = dot((0, 0, 1), -312)
    reflect = dot((0.094, 0.013, 0.994), 3)
    if band:
        tint = grade(
            reflect,
            [
                (0, "#6f6473"),
                (0.4, "#736677"),
                (0.67, "#837388"),
                (0.82, "#b9a6bb"),
                (0.89, "#bfaec4"),
                (0.957, "#f0e1e9"),
                (0.982, "#fff8fd"),
                (1, "#ffffff"),
            ],
            -605,
            80,
            "Satin metal",
        )
        edge = grade(lit_side, [(0.19, "#090610"), (0.23, "#f7e7f4"), (0.44, "#736779")], -605, -215, "Rim")
        weight = grade(lit_side, [(0.38, "#000000"), (0.51, "#ffffff")], -605, -480, "Bevel")
        tint = blend(weight, edge, tint, -220, 42, "Edge light")
        color = blend(stamp.outputs["Fac"], "#1e1024", tint, 0, 172, "Oxidised lip")
    else:
        gloss = dot((0.099, 0.558, 0.822), 310)
        top = grade(
            gloss,
            [
                (0.25, "#5f5067"),
                (0.66, "#79687f"),
                (0.78, "#826f87"),
                (0.86, "#aa93ad"),
                (0.916, "#d3c2cc"),
                (0.964, "#efe0e2"),
                (0.976, "#f8eff3"),
                (0.98, "#fffffd"),
                (1, "#fffefd"),
            ],
            -605,
            287,
            "Porcelain glint",
        )
        base = grade(
            reflect,
            [
                (0.2, "#66556c"),
                (0.74, "#69596f"),
                (0.817, "#705f78"),
                (0.844, "#75637b"),
                (0.852, "#8a788e"),
                (0.922, "#b3a2b4"),
                (0.96, "#c4afc1"),
                (0.996, "#fff8f8"),
                (1, "#fffcfb"),
            ],
            -605,
            23,
            "Reflected silk",
        )
        tint = blend(stamp.outputs["Fac"], base, top, -254, 245, "Upper / lower")
        rim = grade(
            lit_side,
            [
                (0, INK),
                (0.308, INK),
                (0.331, "#fffafd"),
                (0.381, "#e8d9e6"),
                (0.437, "#af99ad"),
                (0.59, "#897488"),
            ],
            -605,
            -247,
            "Drawn contour",
        )
        reach = grade(lit_side, [(0.378, "#000000"), (0.585, "#ffffff")], -605, -493, "Falloff")
        color = blend(reach, rim, tint, 0, 172, "Rim light")

    src = node("VertexColor", -2, 381, "Painted bounce")
    src.layer_name = "Pigment"
    result = blend(0.066, color, src.outputs["Color"], 210, 210, "Tint")
    emit = node("Emission", 421, 202, "Toon")
    out = node("OutputMaterial", 620, 200, "Surface")
    wire(result, emit.inputs[0])
    wire(emit.outputs[0], out.inputs["Surface"])
    ob.data.materials[0] = mat


def _bell(name, center, radius, roll, pitch, azimuth, hole_lat=0.498):
    """Stamped hemispheres with a rolled equator and pierced resonator.

    Both front and back apertures are cut into the lower shell. Their slits
    meet at its bottom. A smaller dark lining sits inside the pierced shell.
    """
    cr, sr, cp, sp = cos(roll), sin(roll), cos(pitch), sin(pitch)

    def orient(x, y, z):
        v = cp * y - sp * z
        return (cr * x + sr * v, -sr * x + cr * v, sp * y + cp * z)

    def position(x, y, z):
        return _add(center, orient(x, y, z))

    ball(name + " · inner shadow", center, (radius - 0.95,) * 3, "#09060b")
    aperture = 0.236
    slit = 0.063
    start = hole_lat - aperture
    end = pi / 2 - asin(slit)
    # Extra latitude samples at both poles of the keyhole.
    rows = [(-pi / 2 + 0.0001) + (start + pi / 2 - 0.0001) * i / 31 for i in range(32)]
    rows += [hole_lat - aperture * cos(pi * i / 22) for i in range(1, 23)]
    rows += [hole_lat + aperture + (end - hole_lat - aperture) * i / 15 for i in range(1, 16)]
    cols = [0, 0.007, 0.016, 0.026] + [i / 70 for i in range(3, 68)] + [0.974, 0.984, 0.993, 1]
    for half in (0, 1):

        def shell(lat, u):
            sl, cl = sin(lat), cos(lat)
            delta = 0
            if lat > start:
                delta = acos(min(1, (cos(aperture) - sl * sin(hole_lat)) / (cl * cos(hole_lat))))
                if lat > hole_lat:
                    delta = max(delta, asin(min(1, slit / cl)))
            theta = azimuth + pi * half + delta + u * (pi - 2 * delta)
            if azimuth < 0 and lat > hole_lat + aperture:
                theta += 0.28 * (lat - hole_lat - aperture)
            n = orient(sin(theta) * cl, sl, cos(theta) * cl)
            col = _silver(n, lat < 0)
            if lat > start and min(u, 1 - u) < 0.02:
                # Visible edge of the polished lip around the little keyhole.
                weight = max(0, 1 - abs(lat - hole_lat) / 0.35)
                col = mix(col, "#fff8ff", weight * (1 - min(u, 1 - u) * 61))
            return _add(center, n, radius), col

        piece = _grid(
            name + (" · shell L" if half == 0 else " · shell R"), rows, cols, shell, ink=0.304, edge=INK
        )
        _polish(piece, [1.0 if lat < 0 else 0.0 for lat in rows for _ in cols])

    # The silver turns inwards at the edges of the real cut-outs. A fine
    # rolled lip catches one crescent of light along the left cheek.
    for angle in (azimuth, azimuth + pi):
        rim = []
        for i in range(49):
            f = 0.265 + (2 * pi - 0.530) * i / 48
            r = radius + 0.04
            dy = r * sin(aperture) * cos(f)
            dx = r * sin(aperture) * sin(f)
            c = r * cos(aperture)
            y = c * sin(hole_lat) + dy * cos(hole_lat)
            v = c * cos(hole_lat) - dy * sin(hole_lat)
            rim.append(position(v * sin(angle) + dx * cos(angle), y, v * cos(angle) - dx * sin(angle)))
        _sweep(
            name + " · aperture",
            rim,
            0.44,
            lambda t, _: _ramp(((0, "#4e394e"), (0.34, "#938093"), (0.67, "#fff7ff"), (1, "#ac92a3")), t),
            6,
        )
    # Folded strip of metal joining the two shells. The narrow upper and
    # lower edges are enamelled dark, with a sharp silver glint at the crown.
    profile = [
        (-5.55, -1.10, 0),
        (-5.0, 0.00, 0),
        (-4.2, 1.04, 0.03),
        (-3.6, 1.64, 0.56),
        (-3.0, 1.95, 0.92),
        (-2.3, 2.2, 1),
        (-1.5, 2.36, 0.93),
        (0.25, 2.42, 0.82),
        (1.8, 2.22, 0.71),
        (2.6, 2.01, 0.60),
        (3.28, 1.77, 0.03),
        (4.3, 0.95, 0.01),
        (5.1, -1.0, 0.0),
    ]

    def flange(row, i):
        h, r, lum = row
        theta = i * pi / 60
        n = orient(sin(theta), 0, cos(theta))
        col = _silver((n[0], 0, n[2]))
        if abs(n[2]) < 0.25:
            col = mix(col, "#130d1e", 1 - abs(n[2]) * 6)
        elif abs(n[2]) < 0.41:
            col = mix(col, "#fffaff", 0.42)
        if abs(h + 2.8) < 0.5:
            col = mix(col, "#fffaff", 0.52)
        return position((radius + r) * sin(theta), h, (radius + r) * cos(theta)), mix("#1c0f21", col, lum)

    band = _grid(name + " · rolled band", profile, range(120), flange, wrap_x=True)
    _polish(band, [r[2] for r in profile for _ in range(120)], True)
    # Round suspension eyelet, with its own hollow opening.
    ring_radius = 6.06
    wire = 2.94
    ring_h = radius + ring_radius + 1.22

    def eyelet(j, i):
        t, a = i * pi / 28, j * pi / 8
        r = ring_radius + wire * cos(a)
        cyl = position(r * cos(t), r * sin(t) - ring_h, wire * sin(a))
        n = orient(cos(t) * cos(a), sin(t) * cos(a), sin(a))
        c = _silver(n, n[1] < -0.3)
        c = mix(c, "#fff7ff", max(0, -sin(t)) ** 6 * 0.7)
        return cyl, c

    _grid(name + " · eyelet", range(16), range(56), eyelet, wrap_x=True, wrap_y=True, ink=0.62, edge=INK)
    return position(0, -ring_h - ring_radius + 1, 0)


def _cord(name, pts, shift):
    def silk(t, n):
        tone = _ramp(
            (
                (0.03, "#090618"),
                (0.24, "#102160"),
                (0.39, "#3364c5"),
                (0.44, "#e4def9"),
                (0.49, "#bcc9e4"),
                (0.53, "#f4f1ea"),
                (0.713, "#fffdfb"),
                (0.76, "#f8f6f8"),
                (0.8, "#dedaea"),
                (0.92, "#fffcff"),
                (1, "#ada4b8"),
            ),
            t + shift,
        )
        return mix("#21182a", tone, 0.27 + abs(n[2]) * 0.8 - n[0] * 0.23)

    path = [_bezier(pts, i / 40) for i in range(41)]
    _sweep(name + " · braided cord", path, 3.93, silk, 16, ink=0.71, edge=INK)
    ball(name + " · knot", path[-1], (2.32, 2.98, 2.32), "#ece1ea")


def _badge():
    # The frame sits at the eye mask's real corner. Its own plane turns into
    # the temple. The two stripes below are bevels on the gold-free silver rim.
    x0, y0, d0 = 729.9, 266.2, 208.5
    a, b = (38.1, -12.6, -16.5), (16.65, 39.25, -3.5)
    normal = _unit(_cross(a, b))
    origin = (x0, y0, d0)

    def at(u, v, h):
        return _add(_add(_add(origin, a, u), b, v), normal, h)

    profile = [
        # Half extent, height, highlight, lowlight
        (0.0001, -10, "#191325", "#110e19"),
        (0.920, -10, "#211b2d", "#120e18"),
        (0.965, -9.3, "#0f0a16", "#0c0a11"),
        (0.986, -7.4, "#0a0611", "#060509"),
        (0.993, -4.1, "#171220", "#07040b"),
        (1.00, -2.7, "#09080e", "#090710"),
        (0.997, -1.6, "#09080e", "#07050c"),
        (0.942, -0.25, "#100c14", "#07050c"),
        (0.931, -0.1, "#4e4654", "#1a131d"),
        (0.910, 0, "#413849", "#1c1723"),
        (0.862, 0, "#302938", "#13111a"),
        (0.851, 0, "#0d0913", "#070610"),
        (0.838, 0, "#0d0913", "#070610"),
        (0.829, 0.81, "#ecddeb", "#897485"),
        (0.814, 1.24, "#ffffff", "#ba9eac"),
        (0.779, 1.32, "#fffaff", "#c6aeb7"),
        (0.770, 0.68, "#f5e9ea", "#9d7b93"),
        (0.758, 0, "#120c16", "#080610"),
        (0.738, 0, "#0e0a12", "#080710"),
    ]
    for i in range(20):
        profile.append((0.723 - (0.72298 * i / 19), 0, "#493e4d", "#130f1c"))
    steps = []
    for corner in range(4):
        for j in range(5):
            angle = pi / 2 * (corner + j / 4)
            steps.append((cos(angle), sin(angle), 1 if corner in (0, 3) else -1, 1 if corner < 2 else -1))

    def paint(row, step):
        radius, h, light, shadow = row
        dx, dy, sx, sy = step
        r = max(0.018, 0.085 * sqrt(max(0, (radius - 0.77) / 0.23))) * radius
        u = sx * (radius - r) + dx * r
        v = sy * (radius - r) + dy * r
        location = at(u, v, h)
        if radius <= 0.723 and h == 0:
            dark = 0.54 + v * 0.27 + u * 0.2
            dark += 0.07 * cos((u - v) * 10)
            dark += 0.07 if u + v > 0.1 else 0.0
        else:
            dark = 0.46 + v * 0.53 + u * 0.14
            if h > 0 and abs(u) > 0.75 and v < 0.08:
                dark -= 0.24
        return location, mix(light, shadow, dark)

    _grid("Obsidian · enamel and silver bevel", profile, steps, paint, wrap_x=True)

    # Extruded glyph tangent to the tilted face. The shape follows the
    # chibi's distinctive wide, asymmetric Z, including its clipped corners.
    outline = [
        (704.3, 250.6),
        (741.1, 238.0),
        (743.1, 239.5),
        (733.3, 276.9),
        (753.3, 269.6),
        (757.9, 277.7),
        (719.4, 291.5),
        (717.6, 287.4),
        (727.9, 252.5),
        (708.3, 258.8),
    ]

    def trace(xy, scale, h):
        x, y = _toward((731, 265), xy, scale)
        det = a[0] * b[1] - a[1] * b[0]
        u = ((x - x0) * b[1] - (y - y0) * b[0]) / det
        v = (a[0] * (y - y0) - a[1] * (x - x0)) / det
        return at(u, v, h)

    # The slim black edging is a second, wider set of shoulder vertices.
    expanded = [
        (702.0, 249.8),
        (741.9, 236.0),
        (745.0, 238.9),
        (735.6, 274.1),
        (754.2, 267.6),
        (760.2, 278.5),
        (718.4, 293.4),
        (715.7, 287.4),
        (725.5, 255.1),
        (707.4, 260.7),
    ]
    vertices, colors, faces = [], [], []
    rings = [
        (expanded, -0.5, "#120c14"),
        (expanded, 0.7, "#120b19"),
        (outline, 1.3, "#1b101f"),
        (outline, 2.2, "#f4e5e7"),
        (outline, 2.72, "#fffafd"),
    ]
    n = len(outline)
    for j, (glyph, h, c) in enumerate(rings):
        base = n * j
        for i, xy in enumerate(glyph):
            vertices.append(trace(xy, 1.0, h))
            colors.append(c)
            if j:
                k = (i + 1) % n
                faces.append((base - n + i, base - n + k, base + k, base + i))
    faces.extend([tuple(reversed(range(n))), tuple(range(base, base + n))])
    mesh("Obsidian · raised Z", vertices, faces, colors, smooth=False)


# Couture strips are swept over pairs of curved selvages. Their blue
# threads follow the cloth on both the outer and the return face.
_LEFT = (
    (0, "#241e30"),
    (0.11, "#423648"),
    (0.13, "#5366a2"),
    (0.185, "#48548c"),
    (0.199, "#342c40"),
    (0.34, "#362b3f"),
    (0.47, "#332a40"),
    (0.62, "#4b4054"),
    (0.635, "#837697"),
    (0.713, "#897a99"),
    (0.731, "#433749"),
    (0.9, "#49394c"),
    (1, "#211825"),
)
_RIGHT = (
    (0, "#27243c"),
    (0.055, "#564465"),
    (0.10, "#222341"),
    (0.146, "#21439a"),
    (0.224, "#4179d9"),
    (0.247, "#372f42"),
    (0.353, "#282037"),
    (0.512, "#46354b"),
    (0.71, "#3e354b"),
    (0.732, "#807ba5"),
    (0.779, "#605893"),
    (0.8, "#342b42"),
    (0.894, "#2b2137"),
    (0.912, "#0b0a1e"),
    (0.932, "#233b7d"),
    (1, "#15265d"),
)
_INDIGO = (
    (0, "#251c33"),
    (0.14, "#182441"),
    (0.201, "#123581"),
    (0.312, "#2851a1"),
    (0.33, "#131124"),
    (0.624, "#3a3047"),
    (0.818, "#352c46"),
    (0.849, "#0d256b"),
    (0.952, "#2657ba"),
    (1, "#0c0d18"),
)
_EBONY = (
    (0, "#13101c"),
    (0.092, "#282034"),
    (0.114, "#5c4b73"),
    (0.171, "#393555"),
    (0.196, "#171427"),
    (0.4, "#1f1c30"),
    (0.512, "#141021"),
    (0.60, "#2e2536"),
    (0.637, "#171322"),
    (0.659, "#dbd8f1"),
    (0.696, "#fff5f3"),
    (0.707, "#131120"),
    (0.919, "#30243a"),
    (0.947, "#1e182c"),
    (0.972, "#957c9b"),
    (1, "#181122"),
)
_MILK = (
    (0, "#96829f"),
    (0.102, "#bcacca"),
    (0.23, "#fff7fa"),
    (0.281, "#fff9f9"),
    (0.422, "#f2e7ef"),
    (0.558, "#eaddf0"),
    (0.781, "#fff8f9"),
    (0.932, "#fff4f5"),
    (1, "#bdacca"),
)
_TIE = (
    (0, "#15101f"),
    (0.119, "#1f1a2b"),
    (0.181, "#312a49"),
    (0.222, "#726d9f"),
    (0.364, "#484575"),
    (0.42, "#251c33"),
    (0.62, "#15101f"),
    (0.8, "#100e19"),
    (1, "#181028"),
)
_DROP = (
    (0, "#aca2c0"),
    (0.125, "#fff8fa"),
    (0.33, "#fff5fa"),
    (0.54, "#cebed0"),
    (0.62, "#e4d4e1"),
    (0.746, "#fff9fa"),
    (1, "#fffbfc"),
)


def _strip(name, left, right, threads, fold=8, loop=0, rim=1.48):
    """Bezier loft of a folded silk ribbon. 'loop' returns the same piece
    of folded satin through the knot, leaving an opening down its side."""
    pale = threads is _MILK or threads is _DROP
    dark = "#756086" if pale else "#070713"
    cols = sorted({c[0] for c in threads} | {i / 12 for i in range(13)})
    n = 22 if loop else 28
    o = 14 if loop else n
    rows = [(i / n, 0) for i in range(n + 1)]
    rows.extend([(1 - i / o, 1) for i in range(o + 1)])

    def shape(t, v, back=0):
        p = _bezier(left, t)
        q = _bezier(right, t)
        x, y, z = _toward(p, q, v)
        # Pinched folds broaden as the silk emerges from the knot.
        ridge = sin(v * pi) * (0.69 + 0.38 * cos(v * pi * 4.1 + t))
        loud = 0.12 + 0.88 * sin(t * 2.0)
        z += fold * loud * ridge
        gather = sin(t * pi)
        if loop:
            z += loop * (0.29 - back) * gather
            y += 8 * gather * back
            x += 5 * gather * back
        else:
            y += 1.1 * back
        z -= 2.2 * back
        if threads is _EBONY:
            z -= 29 * exp(-(((x - 808) / 38) ** 2) - ((y - 459) / 65) ** 2)
            z -= 15 * exp(-(((x - 783) / 19) ** 2) - ((y - 404) / 56) ** 2)
        return x, y, z

    def shade(row, v):
        t, b = row
        base = _ramp(threads, v)
        if loop and threads is not _MILK:
            lum = _ramp_scalar(((0, 0.05), (0.23, 0.26), (0.56, 0.82), (0.83, 1), (0.91, 0.94), (1, 0.51)), t)
            # Short broken glints along folds rather than plastic highlights.
            x = t + 0.13 * cos(v * 6.7 - 0.22) + 0.1 * v
            if x < 0.59 and v > 0.27:
                lum *= 0.68
            if 0.59 < x < 0.81 and v < 0.91:
                lum += 0.13
            if t > 0.56 and v < 0.26:
                lum += 0.25
            if threads is _RIGHT and t > 0.80 and v < 0.15:
                base = mix(base, "#f1ebfe", (t - 0.80) * 6)
            if threads is _RIGHT and 0.68 < v < 0.82:
                lum += 0.19
            if threads is _LEFT and t > 0.79 and v > 0.20:
                lum -= 0.2
            if threads is _LEFT and t > 0.60 and v > 0.60:
                lum += 0.22
            if threads is _LEFT and 0.56 < t < 0.82 and 0.21 < v < 0.61:
                lum += 0.19
        elif pale:
            lum = min(1, 0.13 + t * 1.1)
            if threads is _DROP:
                lum = min(1, 0.15 + 1.57 * t)
                if t < 0.27 and v < 0.5 + t * 0.54:
                    lum *= 0.57
                if t > 0.61 and v < (t - 0.61) * 1.4:
                    lum = 1
                    base = "#fff8fc"
                if 0.18 < v < 0.76 and t > 0.66 + abs(v - 0.4):
                    base = "#c9b5ca"
            else:
                if t > 0.6:
                    lum = 1
                if t < 0.64 + v * 0.22 and v < 0.63:
                    lum *= 0.61
                if t > 0.55 and v < 0.5 - 0.27 * (t - 0.55):
                    base = "#a897b5" if v < 0.23 else "#d7c7dd"
                if t > 0.95 or 0.62 <= v < 0.68:
                    lum *= 0.86
                # Angular highlight breaking across the white folds.
                if 0.50 + (0.18 * v) < t < 0.78 + (0.11 * v) and v > 0.49:
                    lum *= 0.68
                if t > 0.94 - 0.21 * v and v < 0.5 and v > 0.21:
                    base = "#c2acc9"
                if 0.2 < v < 0.31 and t > 0.65 + v * 0.32:
                    base = "#fffaff"
        elif threads is _EBONY:
            lum = min(1, 0.24 + max(0, t - 0.13) * 2.3)
            if t > 0.6 and (v < 0.53 or v > 0.78):
                lum *= 0.68
            if 0.63 < v < 0.74:
                if t < 0.38:
                    base = _ramp(((0.12, "#454772"), (0.25, "#a7a2bb"), (0.38, "#fff7ff")), t)
                if t > 0.84:
                    base = _ramp(((0.84, "#8e819e"), (0.93, "#dddefc"), (0.96, "#fbfbff")), t)
        else:
            lum = min(1, 0.08 + t * 0.98)
        if b:
            lum *= 0.53 if loop else 0.87
        return shape(t, v, b), mix(dark, base, lum)

    _grid(name, rows, cols, shade, wrap_y=True)
    # Real piping encloses the cut ends as well as the exposed side edges.
    for side in (0, 1):
        line(name + " · selvage", [shape(i / 7, side) for i in range(8)], rim, INK)
        if not loop:
            _grid(
                name + " · edge", [(i / n) for i in range(n + 1)], (0, 1), lambda t, b: (shape(t, side, b), INK)
            )
        if loop:
            line(name + " · inside edge", [shape(i / 7, side, 1) for i in range(8)], rim * 0.87, INK)
    line(name + " · fold" if loop else name + " · hem", [shape(1, i / 8) for i in range(9)], rim * 1.07, INK)


def _ramp_scalar(stops, t):
    lo, a = stops[0]
    for hi, b in stops[1:]:
        if t <= hi:
            return a + (b - a) * max(0, (t - lo) / (hi - lo))
        lo, a = hi, b
    return a


def _ribbons():
    # The late white pleats are behind the broad black tail.
    _strip(
        "Satin · ivory inner fold",
        [(737, 290, 198), (805, 330, 66), (843, 400, 17), (848, 437, 8)],
        [(745, 294, 196), (830, 354, 59), (876, 377, 20), (885, 405, 5)],
        _MILK,
        13,
        rim=1.8,
    )
    _strip(
        "Satin · ivory outer fold",
        [(741, 302, 196), (815, 371, 69), (840, 425, 25), (848, 479, 22)],
        [(748, 297, 198), (850, 378, 74), (859, 395, 35), (886, 455, 24)],
        _MILK,
        12,
        rim=1.86,
    )
    _strip(
        "Satin · night train",
        [(734, 296, 171), (748, 377, 71), (772, 475, 14), (784, 548, 26)],
        [(778, 304, 152), (834, 365, 53), (845, 457, -12), (879, 564, 31)],
        _EBONY,
        10,
        rim=2.22,
    )
    # Loose pale lining showing underneath the upper loop.
    _strip(
        "Satin · folded lining",
        [(743, 299, 189), (782, 343, 148), (803, 374, 133), (820, 390, 111)],
        [(745, 288, 199), (795, 320, 151), (845, 319, 108), (864, 342, 76)],
        _MILK,
        6,
        12,
        1.64,
    )
    _strip(
        "Satin · fluttering lining",
        [(745, 300, 181), (788, 354, 149), (807, 380, 144), (821, 406, 131)],
        [(750, 293, 185), (818, 345, 149), (823, 347, 124), (843, 381, 122)],
        _MILK,
        7,
        rim=1.57,
    )
    # Hanging ties move behind the resonators, each with a tucked back flap.
    _strip(
        "Satin · dark tie",
        [(748, 320, 130), (765, 437, 41), (763, 526, 64), (764, 605, 65)],
        [(772, 335, 124), (778, 460, 32), (789, 506, 57), (781, 616, 63)],
        _TIE,
        2,
        rim=1.17,
    )
    _strip(
        "Satin · dark tie II",
        [(772, 320, 116), (785, 409, 48), (784, 526, 43), (789, 615, 50)],
        [(780, 328, 109), (797, 401, 29), (809, 534, 31), (822, 593, 38)],
        _TIE,
        5,
        rim=1.42,
    )
    for i, (top, bottom) in enumerate(
        [
            ((789, 491, 34), (795, 533, 56)),
            ((805, 480, 20), (817, 533, 51)),
        ],
        1,
    ):

        def enamel(t, n):
            c = _ramp(
                ((0, "#100f25"), (0.44, "#100e17"), (0.67, "#253b7e"), (0.86, "#474474"), (1, "#b29fbc")), t
            )
            return mix("#070518", c, n[2] * 1.3)

        label = "Satin · toggle " + str(i)
        _sweep(label, [_toward(top, bottom, k / 16) for k in range(17)], 3.44, enamel, 14, ink=0.58, edge=INK)
        ball(label + " · ferrule", bottom, (2.35, 2.56, 2.35), "#a994b6")
    _strip(
        "Satin · pearl pendant I",
        [(793, 530, 56), (795, 549, 69), (789, 590, 74), (788, 623, 76)],
        [(797, 530, 56), (800, 552, 71), (811, 582, 71), (812, 602, 67)],
        _DROP,
        3,
        rim=1.24,
    )
    _strip(
        "Satin · pearl pendant II",
        [(815, 531, 51), (818, 551, 60), (820, 568, 59), (823, 601, 60)],
        [(819, 531, 51), (825, 547, 56), (839, 568, 54), (845, 587, 47)],
        _DROP,
        4,
        rim=1.48,
    )
    _strip(
        "Satin · lapis fold",
        [(711, 291, 182), (715, 309, 173), (722, 351, 163), (715, 369, 154)],
        [(743, 285, 171), (743, 330, 171), (752, 356, 165), (746, 385, 158)],
        _INDIGO,
        10,
        19,
        1.76,
    )
    _strip(
        "Satin · temple loop",
        [(700, 279, 194), (686, 296, 192), (666, 310, 178), (654, 336, 174)],
        [(731, 300, 195), (714, 336, 193), (719, 348, 194), (716, 368, 189)],
        _LEFT,
        10,
        31,
        2.12,
    )
    _strip(
        "Satin · side loop",
        [(744, 280, 182), (776, 290, 162), (823, 303, 173), (834, 326, 135)],
        [(735, 296, 192), (757, 324, 181), (786, 386, 171), (802, 371, 149)],
        _RIGHT,
        11,
        39,
        2.09,
    )


def build():
    near = _bell("Suzune I", (761.5, 497.1, 89), 32.15, 0.031, 0.208, -0.102)
    far = _bell("Suzune II", (811.4, 484.2, 61), 32.65, 0.318, 0.214, 0.336, 0.526)
    _cord("Suzune I", [(741, 300, 179), (750, 341, 168), (755, 381, 120), near], -0.025)
    _cord("Suzune II", [(742, 302, 176), (765, 345, 148), (786, 393, 89), far], 0.03)
    _ribbons()
    _badge()
