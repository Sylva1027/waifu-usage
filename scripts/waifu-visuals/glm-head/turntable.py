"""Render a camera orbit from the saved head. All changes stay in this process."""

from math import tau
from pathlib import Path

import bpy
from mathutils import Matrix

scene = bpy.context.scene
root = Path(bpy.data.filepath).parent
assert scene.camera.name == "01 · Drawing match"
assert not bpy.data.libraries
assert all(im.packed_file or im.source != "FILE" for im in bpy.data.images)
print("REOPEN", len(scene.objects), scene.camera.name, flush=True)
(root / "work").mkdir(exist_ok=True)
scene.render.filepath = str(root / "work" / "reopen.png")
bpy.ops.render.render(write_still=True)

dest = root / "orbit"
dest.mkdir(exist_ok=True)
cam = bpy.data.objects["02 · Front"]
scene.camera = cam
cam.data.ortho_scale = 10.5
front = cam.matrix_world.copy()
scene.render.resolution_x = 1200
scene.render.resolution_y = 800
scene.render.resolution_percentage = 100
scene.render.film_transparent = False
scene.render.image_settings.color_mode = "RGB"
scene.render.image_settings.compression = 5
scene.render.use_persistent_data = True
scene.world.color = (0.8388, 0.80695, 0.87962)
scene.cycles.samples = 7
count = 240
for frame in range(count):
    cam.matrix_world = Matrix.Rotation(-tau * frame / count, 4, "Z") @ front
    scene.render.filepath = str(dest / f"{frame:04d}.png")
    bpy.ops.render.render(write_still=True)
    print("ORBIT", frame, flush=True)
