"""Add the art pass to a READ-ONLY full/ source. Never overwrite the initial maquette."""

import argparse
import importlib
from pathlib import Path
import sys
import time
import bpy

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).parent))
import studio  # noqa: E402


def main():
    flags = argparse.ArgumentParser()
    flags.add_argument("--parts", default="atelier,porcelain,dress,hair,tail,ink")
    flags.add_argument("--save", action="store_true")
    flags.add_argument("--draft")
    flags.add_argument("--views", default="1")
    flags.add_argument("--size", type=int, default=100)
    flags.add_argument("--samples", type=int, default=8)
    args = flags.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    src = Path(bpy.data.filepath)
    assert src.parent.name == "full" and src.stem in {"GLM-Embrace", "GLM-Full"}
    target = src.parent.parent / "polish"
    target.mkdir(exist_ok=True)
    scene = bpy.context.scene
    scene.render.resolution_percentage = args.size
    scene.frame_set(1)
    studio.BONES.update({ob.name: ob for ob in scene.objects if ob.type == "EMPTY"})
    bpy.context.view_layer.update()
    for name in args.parts.split(","):
        start = time.monotonic()
        importlib.import_module("polish_" + name).build()
        bpy.context.view_layer.update()
        print(name, round(time.monotonic() - start, 2), flush=True)
    scene.frame_set(1)
    scene.cycles.samples = args.samples
    scene.render.film_transparent = True
    scene.render.image_settings.color_mode = "RGBA"
    if args.save:
        bpy.context.preferences.filepaths.save_version = 0
        scene.render.filepath = "//portrait/###" if src.stem == "GLM-Embrace" else "//orbit/###"
        scene["Art pass"] = "Moonlight · 2.2b / " + args.parts
        bpy.ops.wm.save_as_mainfile(filepath=str(target / src.name), relative_remap=False, compress=True)
    if args.draft:
        for f in map(int, args.views.split(",")):
            scene.frame_set(f)
            scene.render.filepath = str(target / f"{args.draft}-{f:03d}.png")
            bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
