"""Paint in native pattern coordinates. Each folded mesh carries its own packed sRGB map."""

import bpy
import numpy as np


def objects(prefix):
    return [ob for ob in bpy.context.scene.objects if ob.type == "MESH" and ob.name.startswith(prefix)]


def field(w=1024, h=512):
    return np.meshgrid((np.arange(w) + 0.5) / w, (np.arange(h) + 0.5) / h)


def smooth(x):
    v = np.clip(x, 0.0, 1.0)
    return v * v * (3 - 2 * v)


def gate(x, a, feather=0.015):
    return smooth((x - a) / feather + 0.5)


def rgb(code):
    return np.array(list(bytes.fromhex(code.lstrip("#"))), float)


def mix(c, d, m):
    if isinstance(d, str):
        d = rgb(d)
    return c + (d - c) * np.asarray(m)[..., None]


def band(pal, light):
    colors = np.array([rgb(c) for c in pal.split()])
    slots = np.linspace(0, 1, len(colors))
    return np.stack([np.interp(light, slots, v) for v in colors.T], axis=-1)


def image(name, pixels):
    h, w = pixels.shape[:2]
    im = bpy.data.images.new(name, width=w, height=h, alpha=True, float_buffer=False)
    im.colorspace_settings.name = "sRGB"
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[:, :, :3] = np.clip(pixels / 255, 0, 1)
    im.pixels.foreach_set(rgba.reshape(-1))
    im.update()
    im.pack()
    return im


def paint(ob, im, cols=None, *, closed=True, coords=None, width=None, edge=None):
    mesh = ob.data
    idx = np.empty(len(mesh.loops), dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", idx)
    if coords is None:
        assert len(mesh.vertices) % cols == 0, ob.name
        u = idx % cols / (cols if closed else cols - 1)
        v = idx // cols / (len(mesh.vertices) // cols - 1)
        if closed:
            # Split the wrap on the last set of quads, without cutting the surface.
            seam = np.arange(cols - 1, (len(mesh.vertices) // cols - 1) * cols, cols) * 4
            seam = (seam[:, None] + np.arange(4)).ravel()
            u[seam] += u[seam] < 0.5
        uv = np.column_stack((u, np.clip(v, 0.001, 0.999)))
    else:
        uv = coords[idx]
    tex = mesh.uv_layers.new(name="Atelier")
    tex.data.foreach_set("uv", np.ascontiguousarray(uv, dtype=np.float32).reshape(-1))
    tex.active_render = True
    m = ob.active_material.copy()
    ob.active_material = m
    m.name = im.name
    nt = m.node_tree
    old = next(nd for nd in nt.nodes if nd.type == "VERTEX_COLOR")
    img = nt.nodes.new("ShaderNodeTexImage")
    img.image = im
    img.location = (-520, 470)
    if not closed:
        img.extension = "EXTEND"
    for link in list(old.outputs[0].links):
        nt.links.new(img.outputs[0], link.to_socket)
    nt.nodes.remove(old)
    for nd in nt.nodes:
        if nd.type == "MAP_RANGE" and width is not None:
            nd.inputs[1].default_value = width - 0.025
            nd.inputs[2].default_value = width + 0.025
        if nd.type == "MIX_RGB" and edge:
            nd.inputs[1].default_value = (*((rgb(edge) / 255) ** 2.2), 1)
    mesh.update()
    return m


def basis(o):
    points = np.empty(len(o.data.vertices) * 3, np.float32)
    o.data.vertices.foreach_get("co", points)
    return points.reshape(-1, 3)[:, [0, 2, 1]] * np.array([100, -100, -100]) + [0, 400, 0]


def sculpt(o, offset):
    # Local deltas are additive to the old pose, including its portrait correction.
    if not o.data.shape_keys:
        o.shape_key_add(name="Basis", from_mix=False)
    key = o.shape_key_add(name="Tailoring", from_mix=False)
    xyz = (basis(o) + offset - [0, 400, 0])[:, [0, 2, 1]] * [0.01, -0.01, -0.01]
    key.data.foreach_set("co", np.ascontiguousarray(xyz, dtype=np.float32).ravel())
    key.value = 1
    o.data.update()
