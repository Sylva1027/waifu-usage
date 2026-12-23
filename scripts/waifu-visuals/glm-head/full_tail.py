"""Sweep a two-tone brush around a continuous, weighted chain from the sacrum."""

from math import pi, sin, cos, tau, floor
from functools import lru_cache

import bpy
import numpy as np
from mathutils import Vector

import studio
from reading_costume import pt, norm, band, world, surface, Y
from studio import clamp, blend, quads, cat

# x, downward height, anterior depth, radius. Both ends are tucked into
# volumes, at the sacrum and the central lock at the white tip.
path = [
    (0, 974, -51, 23),
    (0, 984, -174, 43),
    (68, 998, -303, 69),
    (202, 1001, -313, 85),
    (315, 1004, -199, 109),
    (383, 1032, -74, 131),
    (405, 1112, 26, 144),
    (389, 1181, 88, 120),
    (333, 1221, 148, 87),
    (287, 1277, 188, 48),
    (302, 1339, 212, 0.45),
]
ebony = ["#100c1c", "#191524", "#262033", "#362e43", "#50435e", "#796a86"]
snow = ["#675b79", "#a595b2", "#c2b2cb", "#dfd4e4", "#f8eff9", "#fffbff"]
bones = len(path) - 1


def center(t):
    return np.array(cat(path, t)[:3])


def rig(parent):
    skel = bpy.data.armatures.new("Brush · skeleton")
    obj = bpy.data.objects.new("Tail · FK", skel)
    studio.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    obj.show_in_front = True
    skel.display_type = "OCTAHEDRAL"
    bpy.ops.object.mode_set(mode="EDIT")
    root = skel.edit_bones.new("Sacrum")
    root.head = world((0, 976, 1))
    root.tail = world(path[0][:3])
    root.use_deform = False
    prev = root
    for i in range(bones):
        joint = skel.edit_bones.new(f"Brush.{i + 1:02}")
        joint.head = prev.tail
        joint.tail = world(path[i + 1][:3])
        joint.parent = prev
        joint.use_connect = True
        joint.align_roll(Vector((0, 0, 1)))
        prev = joint
    bpy.ops.object.mode_set(mode="OBJECT")
    for pb in obj.pose.bones:
        pb.rotation_mode = "XYZ"
        pb.lock_location = (True,) * 3
        pb.lock_scale = (True,) * 3
    obj.pose.bones["Sacrum"].lock_rotation = (True,) * 3
    obj.select_set(False)
    obj["Description"] = "Pose Brush.01 to Brush.10 in order, from base to white tip."
    return obj


def weights(obj, chain, params, m):
    """Smooth transitions between pairs of bones, preserving the full tuft."""
    groups = [obj.vertex_groups.new(name=f"Brush.{i + 1:02}") for i in range(bones)]
    for j, t in enumerate(params):
        u = clamp(bones * t - 0.5, 0, bones - 1)
        k = floor(u)
        f = u - k
        f = f * f * (3 - 2 * f)
        ring = list(range(j * m, (j + 1) * m))
        groups[k].add(ring, 1 - f, "REPLACE")
        if f > 0:
            groups[k + 1].add(ring, f, "REPLACE")
    mod = obj.modifiers.new("Brush · flex", "ARMATURE")
    mod.object = chain
    mod.use_deform_preserve_volume = True


@lru_cache(None)
def frame(t):
    x, y, p, r = cat(path, t)
    axis = norm(center(t + 0.001) - center(t - 0.001))
    # Transport the crown of the plume; avoid rotating markings around it.
    up = -Y
    for u in np.linspace(0, t, 16):
        tangent = norm(center(u + 0.001) - center(u - 0.001))
        up = norm(up - up.dot(tangent) * tangent)
    side = norm(np.cross(axis, up))
    return pt(x, y, p), r, axis, up, side


def pigment(t, theta, n, v=0, accent=0, lock=None):
    a = theta + 0.90 * sin(t * 6.2) - 0.105 * cos(3 * theta + t * 5) + 0.022 * sin(6 * theta)
    ridge = 2 * abs(((a * 16 / tau) % 1) - 0.5)
    inner = 2 * abs(((a * 9 / tau) % 1) - 0.5)
    delta = t - 0.675 + 0.078 * (ridge - 0.52) + 0.045 * (inner - 0.55) + 0.015 * cos(5 * theta - 0.6)
    val = n.dot(pt(-0.185, -0.28, 0.185))
    # Cool satin sheen, broken into sloped, tapered facets.
    glint = clamp((sin(t * 27 - 1.5 + 2.9 * ridge + 1.1 * inner) - 0.41) * 15)
    h = 0.33 + val + 0.049 * cos(12 * a) + 0.071 * (1 - inner) + accent
    h -= 0.071 * clamp((ridge - 0.73) * 8) + 0.21 * clamp((0.41 - t) * 5)
    h += 0.128 * glint * clamp((val + 0.07) * 4)
    dark = band(ebony, h)
    pearl = band(snow, 0.515 + 0.86 * val + 0.139 * (1 - inner) - 0.115 * ridge + 0.048 * glint + accent)
    sep = clamp(0.50 + delta * 240) if lock is None else lock
    c = blend(dark, pearl, sep)
    rim = clamp((n.dot(pt(0.28, -0.965, -0.08)) - 0.949) * 40)
    return blend(c, "#cfcaed", 0.84 * rim * clamp((t - 0.3) * 7))


def coat(chain):
    n, m = 255, 328
    verts = []
    colors = []
    times = np.linspace(0, 1, n)
    for t in times:
        origin, r, axis, up, side = frame(t)
        for j in range(m):
            a = tau * j / m
            normal = up * cos(a) + side * sin(a)
            lobe = 0.009 * sin(13 * a + 2.3 * t) + 0.008 * cos(7 * a - 12 * t)
            verts.append(origin + r * (1 + lobe) * normal)
            colors.append(pigment(t, a, normal))
    faces = quads(n, m, True)
    faces.extend([tuple(range(m - 1, -1, -1)), tuple(range(m * (n - 1), n * m))])
    ob = surface("Brush · sable and pearl", verts, faces, colors, edge="#16101f", threshold=0.235)
    weights(ob, chain, times, m)


def tuft(chain, j, start, stop, a, width, lift, twist, white):
    # Curved pointed guard locks. Their roots sink into the core and the tip
    # curves away along the tangent rather than ending in a rosette of cones.
    n, m = 33, 20
    verts = []
    colors = []
    times = np.linspace(start, stop, n)
    for k, t in enumerate(times):
        f = k / (n - 1)
        origin, r, axis, up, side = frame(t)
        theta = a + twist * f + 0.093 * sin(pi * f)
        h = clamp((f - 0.10) / 0.79)
        dr = lift * (0.70 * h * h + 0.33 * sin(h * pi))
        radius = r * (0.695 + 0.138 * sin(f * pi) + 0.273 * f) + dr
        spread = width * (0.55 + 0.51 * sin(pi * f)) * max(0.001, 1 - f**2) ** 0.75
        for b in range(m):
            z = cos(tau * b / m)
            w = sin(tau * b / m)
            angle = theta + spread * w / max(36, r)
            normal = up * cos(angle) + side * sin(angle)
            d = radius + 0.134 * z * spread
            u = origin + normal * d + axis * (spread * 0.22 * w)
            verts.append(u)
            accent = 0.012 * z - 0.04 * w + 0.026 * sin(j * 4) - 0.048 * clamp((w - 0.6) * 6)
            colors.append(pigment(t, angle, normal, w, accent, white))
    faces = quads(n, m, True)
    faces.extend([tuple(range(m - 1, -1, -1)), tuple(range(m * (n - 1), n * m))])
    ob = surface(
        "Brush · " + ("frost" if white else "silk"),
        verts,
        faces,
        colors,
        edge="#20182b" if white else "#100d1d",
        threshold=0.16,
    )
    weights(ob, chain, times, m)


def build(pivot):
    studio.section("18 | Brush · ten bones")
    studio.use(pivot.name)
    chain = rig(pivot)
    coat(chain)
    j = 0
    for start, end, count, reach, lift, w, color in [
        (0.23, 0.48, 5, 0.042, 27, 28, 0),
        (0.335, 0.545, 8, 0.048, 28, 35, 0),
        (0.48, 0.663, 11, 0.048, 13, 34, 0),
        (0.68, 0.884, 9, 0.046, 15, 34, 1),
        (0.772, 0.944, 6, 0.037, 12, 25, 1),
    ]:
        for i in range(count):
            a = tau * i / count + 0.175 * sin(j * 0.67) + start
            stop = end + reach * sin(j * 4.2)
            tuft(
                chain,
                j,
                start + 0.028 * sin(j * 3),
                stop,
                a,
                w * (1 + 0.16 * cos(j)),
                lift * (1 + 0.27 * sin(j)),
                0.65 + 0.21 * cos(4 * j),
                color,
            )
            j += 1
    return chain
