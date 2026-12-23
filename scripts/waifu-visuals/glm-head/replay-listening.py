"""Transfer the approved listening shot's camera and facial controls, for comparison."""

import json
from pathlib import Path

import bpy
from mathutils import Matrix

scene = bpy.context.scene
source = Path(bpy.data.filepath)
obs = bpy.data.objects
root = obs["GLM • Head"]
props = ["Blink L", "Blink R", "Look left"]


def rows(mat):
    return [list(row) for row in mat]


if source.stem == "GLM-Motion":
    out = source.parent / "reading" / "v2" / "listening.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    record = dict(camera=rows(scene.camera.matrix_world), scale=scene.camera.data.ortho_scale, poses={})
    for frame in [1, 21, 24, 53, 71, 84, 101, 140, 144, 186, 225]:
        scene.frame_set(frame)
        record["poses"][frame] = [
            rows(root.matrix_world),
            [root[k] for k in props],
            *[list(obs["Ear · " + s].rotation_euler) for s in ["left", "right"]],
        ]
    out.write_text(json.dumps(record))
else:
    out = source.parent
    record = json.loads((out / "listening.json").read_text())
    cam = scene.camera
    cam.matrix_world = Matrix(record["camera"])
    cam.data.ortho_scale = record["scale"]
    scene.render.resolution_x = 1200
    scene.render.resolution_y = 800
    scene.cycles.samples = 8
    for f, (matrix, pose, left, right) in record["poses"].items():
        root.matrix_world = Matrix(matrix)
        for key, value in zip(props, pose):
            root[key] = value
        obs["Ear · left"].rotation_euler = left
        obs["Ear · right"].rotation_euler = right
        root.update_tag()
        bpy.context.view_layer.update()
        scene.render.filepath = str(out / "listening" / f"{int(f):04d}.png")
        bpy.ops.render.render(write_still=True)
