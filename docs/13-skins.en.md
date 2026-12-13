# Character skins and palettes

[简体中文](13-skins.md) · English

Character skins are available in **Waifu**. Some character artwork is by [ZipZipPipe](https://space.bilibili.com/4168597); thank you for the artwork.

## Select and configure

Use the clothing icon to open “Appearance” and choose ChatGPT, Claude, GLM, Gemini, DeepSeek, Kimi, Qwen, Grok, or simple mode.

The picker shows light and dark captures of each dashboard scene side by side. Light moves across Qwen’s silk. GLM’s ribbons, stitches and running lights follow the folds of a coarse weave. In the Share image window, turn on “Show character” to use front-view artwork on portrait cards and side-view artwork on landscape cards. The browser saves your skin and the character toggle, including when you switch to simple mode.

![Character skin selector](images/skin-picker-en.png)

Lite uses a fixed dark interface and does not display characters or the studio; existing Waifu preferences are retained for a return to Waifu.

## Palette studio

Open `/skin-palette-studio.html` in the Waifu service to preview palettes independently. Source maintenance uses:

- [public/skin-palettes.js](../public/skin-palettes.js): hand-authored palette source.
- [public/skins.js](../public/skins.js): character registry, share assets, and artwork placement.
- [public/skin-palette-studio.html](../public/skin-palette-studio.html): palette studio.
- [public/assets/skins/](../public/assets/skins/): 32 character WebP images for usage share cards.
- [scripts/prepare-skin-assets.mjs](../scripts/prepare-skin-assets.mjs): asset generation and checks.

The preparation script generates `public/skin-bootstrap.js` and `public/skin-assets.json`. Keep authoring PNGs in `authoring/skins/light/` and `authoring/skins/dark/` locally. To migrate an older checkout, move the entire `lineart assets/` directory to `authoring/skins/`, preserving its filenames and subdirectories. The public repository and release packages use the generated WebPs.

## Changes and checks

On Windows, run these read-only checks in PowerShell 7 from the repository root:

```powershell
npm.cmd run skins:palette
npm.cmd run skins:check
npm.cmd run skins:check:sources
```

`skins:check` verifies release assets; `skins:check:sources` additionally checks authoring PNGs and reports a skip when they are absent.

After changing a palette or deliberately regenerating assets, run the following in order. Prepare the required authoring images before regeneration:

```powershell
npm.cmd run skins:palette
npm.cmd run skins:prepare
npm.cmd run skins:check:sources
```

Check light and dark palettes, initial display and reload, scene switching, keyboard focus, and reduced motion. Verify the character toggle and PNG export on both portrait and landscape usage share cards. The [visual preview guide (Chinese)](../public/dev/waifu-visuals/README.md) covers local scenes, badges, and achievement cards. See [development](03-development.en.md) for the environment and browser configuration.
