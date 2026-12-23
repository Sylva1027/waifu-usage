"""Continuous local-space cheek colour for the reading rig and its moving lids."""

import bpy
from studio import col, lin


def complexion(face):
    tree = bpy.data.node_groups.new("GLM · Porcelain", "ShaderNodeTree")
    tree.interface.new_socket(name="Skin", in_out="OUTPUT", socket_type="NodeSocketColor")

    def node(kind, x, y):
        n = tree.nodes.new(kind)
        n.location = x, y
        return n

    def plug(dst, src):
        if isinstance(src, bpy.types.NodeSocket):
            tree.links.new(src, dst)
        elif isinstance(src, str):
            dst.default_value = (*lin(col(src)), 1)
        else:
            dst.default_value = src

    def math(op, a, b, x, y):
        n = node("ShaderNodeMath", x, y)
        n.operation = op
        plug(n.inputs[0], a)
        plug(n.inputs[1], b)
        return n.outputs[0]

    # Object coordinates use the deformed shading point, including on a lid.
    # Sample in the cheek mesh's frame, independent of its parent pivots.
    tex = node("ShaderNodeTexCoord", -1700, 0)
    tex.object = face
    xyz = node("ShaderNodeSeparateXYZ", -1480, 0)
    plug(xyz.inputs[0], tex.outputs["Object"])
    x, y, z = xyz.outputs
    lateral = math("ABSOLUTE", x, 0, -1280, 130)
    v = math("MULTIPLY", z, -1, -1280, -200)

    def ellipse(cx, cy, rx, ry, row):
        def term(coord, center, width, line):
            delta = math("SUBTRACT", coord, center, -1040, line)
            norm = math("DIVIDE", delta, width, -850, line)
            return math("MULTIPLY", norm, norm, -660, line)

        dz = term(v, cy, ry, row)
        if rx:
            dx = term(lateral, cx, rx, row + 210)
            dz = math("ADD", dx, dz, -470, row)
        return math("POWER", 0.36787944, dz, -280, row)

    def blend(base, tint, weight, gain, title, x, row):
        mx = node("ShaderNodeMixRGB", x, row)
        mx.label = title
        plug(mx.inputs[0], math("MULTIPLY", weight, gain, -75, row))
        plug(mx.inputs[1], base)
        plug(mx.inputs[2], tint)
        return mx.outputs[0]

    # Shade the curve towards the temples and under the jaw, with one broad
    # reflected light. No threshold or separate left/right highlight patches.
    outer = math("MULTIPLY", lateral, lateral, -700, 600)
    recede = math("ADD", y, 2.10, -700, 365)
    tone = blend("#fce8e3", "#eeafa7", outer, 0.15, "Temples", 160, 610)
    tone = blend(tone, "#e7a69e", recede, 0.29, "Round of jaw", 360, 360)
    tone = blend(tone, "#f5ac9c", ellipse(0, 0.795, 0, 0.29, 60), 0.39, "Fringe shade", 560, 60)
    tone = blend(tone, "#ffa996", ellipse(0.955, 1.535, 0.51, 0.32, -422), 0.57, "Blush", 760, -422)
    tone = blend(tone, "#ffefe8", ellipse(0, 2.285, 1.08, 0.16, -880), 0.28, "Bounce", 960, -880)
    plug(node("NodeGroupOutput", 1180, -890).inputs[0], tone)
    return tree


def apply():
    face = bpy.data.objects["Face • cheeks and jaw"]
    shader = complexion(face)
    lids = bpy.data.materials.new("GLM · Lids")
    lids.use_nodes = True
    tree = lids.node_tree
    tree.nodes.remove(tree.nodes.get("Principled BSDF"))
    emit = tree.nodes.new("ShaderNodeEmission")
    tree.links.new(emit.outputs[0], tree.nodes.get("Material Output").inputs[0])
    for ob in bpy.context.scene.objects:
        if ob.name.startswith(("Upper lid •", "Lower lid •")):
            ob.data.materials[0] = lids

    for mat in (face.data.materials[0], lids):
        tree = mat.node_tree
        group = tree.nodes.new("ShaderNodeGroup")
        group.node_tree = shader
        group.location = (-410, 350)
        if mat == lids:
            tree.links.new(group.outputs[0], emit.inputs[0])
        else:
            src = next(n for n in tree.nodes if n.type == "VERTEX_COLOR")
            target = src.outputs[0].links[0].to_socket
            tree.nodes.remove(src)
            tree.links.new(group.outputs[0], target)
