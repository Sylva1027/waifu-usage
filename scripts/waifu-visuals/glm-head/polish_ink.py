"""A single fine outer contour at final render size, separate from the inner lines."""

import bpy


def build():
    scene = bpy.context.scene
    assert not scene.use_nodes
    scene.use_nodes = True
    tree = scene.node_tree
    tree.nodes.clear()

    def add(kind, x, y):
        node = tree.nodes.new("CompositorNode" + kind)
        node.location = (x, y)
        return node

    layers = add("RLayers", -720, 100)
    matte = add("DilateErode", -468, 30)
    matte.mode = "DISTANCE"
    matte.distance = round(1.78 * scene.render.resolution_percentage / 100.0)
    tree.links.new(layers.outputs["Alpha"], matte.inputs[0])
    soften = add("Blur", -277, 30)
    soften.filter_type = "GAUSS"
    soften.size_x = 1
    soften.size_y = 1
    tree.links.new(matte.outputs[0], soften.inputs[0])
    ink = add("SetAlpha", -96, 30)
    ink.mode = "APPLY"
    ink.inputs[0].default_value = (0.0065, 0.0036, 0.0145, 1)
    tree.links.new(soften.outputs[0], ink.inputs[1])
    over = add("AlphaOver", 86, 149)
    tree.links.new(ink.outputs[0], over.inputs[1])
    tree.links.new(layers.outputs[0], over.inputs[2])
    out = add("Composite", 306, 149)
    tree.links.new(over.outputs[0], out.inputs[0])
