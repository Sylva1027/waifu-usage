// Capture full-resolution presentation sheets, then test the standalone viewer offline.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveBrowserRuntime } from "../../skin-palette/capture.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const polish = process.argv.includes("--polish");
const out = join(root, "output/glm-head", polish ? "polish" : "full");
const runtime = await resolveBrowserRuntime();
const browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
const errors = [];
const labels = ["正面", "右斜", "右侧", "右后", "背面", "左后", "左侧", "左斜"];
const viewer = pathToFileURL(join(out, "GLM-Full.html")).href;
const page = await browser.newPage({
  viewport: { width: polish ? 3000 : 1936, height: 1384 },
  offline: true,
  locale: "zh-CN",
});
page.on("pageerror", (e) => errors.push(e.message));
page.on("request", (req) => {
  if (req.url().startsWith("http")) errors.push(req.url());
});
try {
  await page.goto(viewer);
  await page.addStyleTag({
    content: `header,footer{display:none}main{height:100vh}body{background:linear-gradient(152deg,#f7f5fa,#eae6f0)}figure{height:100%;width:${polish ? "33.333%" : "50%"}}figure+figure{border:none}figure>div{height:89%}figcaption{font-size:25px;color:#40334e;letter-spacing:.12em}#pair:after{content:"";position:absolute;top:4%;bottom:4%;width:1px;background:#cdc5d6;${polish ? "left:33.333%;box-shadow:1000px 0 #cdc5d6" : ""}}`,
  });
  await page.evaluate(() => Promise.all([...document.querySelectorAll("#pair img")].map((im) => im.decode())));
  await page.screenshot({ path: join(out, "GLM-Compare.png") });
  if (polish) {
    await page.setViewportSize({ width: 2250, height: 2080 });
    await page.evaluate(async () => {
      const sources = [...document.querySelectorAll("figure img")];
      const captions = [...document.querySelectorAll("figcaption")].map((c) => c.textContent);
      const sheet = document.createElement("div");
      sheet.style.cssText =
        "display:grid;grid-template-columns:repeat(3,750px);grid-template-rows:80px repeat(4,500px);text-align:center";
      for (const label of captions) {
        const title = document.createElement("div");
        title.style.cssText = "font-size:24px;line-height:80px;letter-spacing:.14em";
        title.textContent = label;
        sheet.append(title);
      }
      // Match the scale of each row in design space, including the larger final render.
      const rows = [
        [
          [313, 272, 555],
          [365, 308, 571],
        ],
        [
          [293, 591, 536],
          [335, 637, 551],
        ],
        [
          [303, 850, 778],
          [387, 902, 800],
        ],
        [
          [356, 1247, 298],
          [437, 1313, 307],
        ],
      ];
      for (const [art, model] of rows) {
        for (const [i, source] of sources.entries()) {
          const [x, y, w] = i === 0 ? art : model;
          const img = source.cloneNode();
          const tile = document.createElement("div");
          tile.style.cssText =
            "overflow:hidden;position:relative;border-top:2px solid #d6cfe0;" +
            (i ? "border-left:2px solid #d6cfe0" : "");
          const factor = 750 / w;
          img.style.cssText =
            "position:absolute;left:" +
            -x * factor +
            "px;top:" +
            -y * factor +
            "px;width:" +
            (i ? 1240 : 1086) * factor +
            "px";
          tile.append(img);
          sheet.append(tile);
        }
      }
      document.body.replaceChildren(sheet);
      await Promise.all([...document.images].map((im) => im.decode()));
    });
    await page.screenshot({ path: join(out, "GLM-Details.png") });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await page.getByText("360° 转台", { exact: true }).click();
  const waitImage = () => page.evaluate(() => document.querySelector("#view").decode());
  await waitImage();
  await page.locator("[data-k='72']").click();
  assert.equal(await page.locator("output").textContent(), "180°");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await page.locator("output").textContent(), "177.5°");
  await page.locator("#theme").click();
  await page.locator("#play").click();
  await page.waitForFunction(() => +document.querySelector("input").value > 73);
  await page.locator("#play").click();
  await page.locator("[data-k='0']").click();
  await page.mouse.move(510, 495);
  await page.mouse.down();
  await page.mouse.move(690, 495, { steps: 9 });
  await page.mouse.up();
  assert.equal(await page.locator("output").textContent(), "90°");
  await waitImage();
  if (polish) {
    const after = await page.locator("#view").evaluate((el) => el.src);
    await page.locator("#before").click();
    await waitImage();
    assert.notEqual(await page.locator("#view").evaluate((el) => el.src), after);
    assert.equal(await page.locator("output").textContent(), "90°");
    await page.locator("#after").click();
    await waitImage();
    assert.equal(await page.locator("#view").evaluate((el) => el.src), after);
  }
  await page.screenshot({ path: join(out, "review.png") });
  await page.locator("#compare").click();
  await page.locator("#theme").click();
  await page.screenshot({ path: join(out, "pair.png") });
  await page.locator("#turn").click();
  for (const version of polish ? ["before", "after"] : [null]) {
    if (version) await page.locator(`#${version}`).click();
    await page.evaluate(async () => {
      const slider = document.querySelector("input");
      for (let k = 0; k < 144; k++) {
        slider.value = k;
        slider.dispatchEvent(new Event("input"));
        const im = document.querySelector("#view");
        await im.decode();
        if (im.naturalWidth !== 800 || im.naturalHeight !== 1000) throw Error(`Bad image ${k}`);
      }
    });
  }
  await page.setViewportSize({ width: 2440, height: 1640 });
  const tiles = await Promise.all(
    labels.map(async (label, i) => {
      const frame = String(1 + i * 18).padStart(3, "0");
      const image = (await readFile(join(out, "orbit", `${frame}.png`))).toString("base64");
      return `<article><img src="data:image/png;base64,${image}"><div><i>${i * 45}°</i> ${label}</div></article>`;
    }),
  );
  await page.setContent(`<!doctype html><html lang=zh-CN><meta charset=utf-8><style>
 body{background:#cbc4d4;display:grid;grid-template-columns:repeat(4,1fr);gap:1px;margin:0}
 article{height:819.5px;position:relative;text-align:center;overflow:hidden;background:linear-gradient(164deg,#f6f4f9,#e9e5f1)}
 img{position:absolute;left:50%;transform:translateX(-50%);top:-8px;height:773px}
 div{position:absolute;bottom:22px;width:100%;color:#44364c;font:500 23px "Microsoft YaHei UI",sans-serif;letter-spacing:.08em}
 i{font:italic 25px Georgia;color:#7a6995;margin-right:12px}</style><body>${tiles.join("")}</body>`);
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  await page.screenshot({ path: join(out, "GLM-Angles.png") });
  assert.deepEqual(errors, []);
  console.log(
    polish ? "Three sheets, 288 offline views and A/B switch OK." : "Two sheets, 144 offline views OK.",
    "Slider, keys, play, drag, themes OK.",
  );
} finally {
  await browser.close();
}
