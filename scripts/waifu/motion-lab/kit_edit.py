"""Small end-to-end edit to test actual artist revisions on a separate file."""
from pathlib import Path
import bpy
import os
import sys

folder = Path(os.environ['MOTION_AUTHOR']) / 'props'
out = Path(sys.argv[sys.argv.index('--')+1]).resolve()
if out.exists() or not out.is_relative_to(folder.resolve()) or out.suffix != '.blend':
    raise ValueError('Choose a new .blend filename under the props directory')
bpy.ops.wm.open_mainfile(filepath=str(folder / 'Atelier-30.blend'), load_ui=False, use_scripts=False)
fan = bpy.data.objects['Guide_fan'].data.splines[0]
fan.points[-1].co.x += .047
fan.points[-1].tilt += .15
fan.points[-2].radius *= 1.09
bpy.ops.wm.save_as_mainfile(filepath=str(out), compress=True, copy=True)
