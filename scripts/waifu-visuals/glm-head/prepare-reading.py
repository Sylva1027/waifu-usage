"""Build the shared poseable head from GLM-Profile.blend, then cache it."""

import sys
from pathlib import Path

import bpy

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).parent))
import reading_eyes  # noqa: E402
import reading_skin  # noqa: E402
import studio  # noqa: E402

scene = bpy.context.scene
obs = bpy.data.objects
orbit = obs["Orbit • azimuth"]
camera = scene.camera
head = obs["GLM • Head"]
orbit.animation_data_clear()
orbit.rotation_euler = (0, 0, 0)
camera.parent = None
orbit["Angle"] = 0.0
studio.BONES.update({o.name: o for o in scene.objects if o.type == "EMPTY"})
reading_eyes.matrix_angle(orbit, head, camera)
knots = [15, 20, 25, 30, 35, 39, 42, 45, 48, 51, 54, 57, 61, 66, 75, 82, 90]
reading_eyes.rig(head, orbit, [-k for k in knots[::-1]] + [0] + knots)
reading_skin.apply()
scene.frame_set(1)
scene.timeline_markers.clear()
scene.name = "GLM · Reading"
bpy.context.preferences.filepaths.save_version = 0
out = Path(bpy.data.filepath).parent.parent / "reading" / "v2"
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=str(out / "Rig.blend"), compress=True)
