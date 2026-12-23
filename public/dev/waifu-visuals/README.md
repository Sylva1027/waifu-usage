# Waifu 视觉开发预览

## GLM 与 Gemini · 逐级跳跃、作息与第三次摸头

[深色狐狸](http://127.0.0.1:4193/desk?skin=glm&theme=dark) · [浅色狐狸](http://127.0.0.1:4193/desk?skin=glm&theme=light) · [直接看两级往返](http://127.0.0.1:4193/desk?skin=glm&theme=dark&start=jump) · [在上方框沿读书](http://127.0.0.1:4193/desk?skin=glm&theme=light&start=chart) · [上星猫猫](http://127.0.0.1:4193/desk?skin=gemini&theme=dark) · [框沿睡猫](http://127.0.0.1:4193/desk?skin=gemini&theme=light&start=sleep)

[深浅逐帧复看](http://127.0.0.1:4193/review) · [离线版](../../../output/glm-routine/GLM.html) · [两次起跳并排](../../../output/glm-routine/Two-steps.mp4) · [第三次摸头四格对照](../../../output/glm-routine/Third-touch.mp4) · [作息、画稿与复现](../../../docs/plans/2026-12-15-waifu-diorama/glm-routine.md)

有图集时运行 `node scripts/glm-home-preview.mjs --pets`。在首页原有皮肤菜单中切换 GLM 和 Gemini。狐狸大多在底部，深色更喜欢蹬上「模型」再上「时间分布」，浅色容易读着读着睡着。在她读书、坐稳或趴睡时试着摸额头，8 秒内第三次，狐狸会用大尾巴护住自己，猫猫会压耳炸毛、露牙哈气。轻碰耳朵、拨星、点书或按住不动不会重复计数。

## Gemini · 星链互动与自主作息

[浅色样例](http://127.0.0.1:4188/desk?theme=light) · [深色样例](http://127.0.0.1:4188/desk?theme=dark) · [原尺寸首页](http://127.0.0.1:4188/) · [深浅同速实拍](../../../output/gemini-home/Gemini-routine.mp4) · [深色星链调整前后](../../../output/gemini-home/Gemini-wire.png)

[从下星开始](http://127.0.0.1:4188/desk?theme=dark&start=c) · [从框沿趴睡开始](http://127.0.0.1:4188/desk?theme=light&start=sleep) · [在浏览器逐帧复看](http://127.0.0.1:4188/review)

[离线逐帧播放器](../../../output/gemini-home/Gemini-touch.html) · [摸头、碰耳和拨星的深浅实拍](../../../output/gemini-home/Gemini-touch.mp4) · [头部比例修正前后同速对照](../../../output/gemini-home/Gemini-touch-compare.mp4) · [同帧对照](../../../output/gemini-home/Gemini-touch.png) · [共用交互与动作衔接](../../../docs/plans/2026-12-15-waifu-diorama/gemini-interaction.md)

在 4188 样例里，慢慢靠近深色猫猫，试试摸头、点左右耳。按住头顶来回摸，她会顺着手蹭。浅色下她爱眯眼，趴在框沿时可以轻碰耳尖。点上星露出的星角，或按住左右拖，松手后可以在回摆中再次接住。下星也能感到这一下。换手、滑降、爬行时要等她先坐稳。

运行 `node scripts/gemini-home-preview.mjs`。浅色首轮先在下星打盹，再爬到「时间分布」左上角睡觉，醒来回到上星。之后每次来到下星，有约七成概率上框睡 22–44 秒。深色首轮沿链往返，此后偶尔上框小憩约 4–11 秒。单段重播仍用下面的两个入口。

样例使用临时数据，保留首页的主题、筛选、图表和滚动。桌面入口等比显示 1920 × 1080 的交互首页。原尺寸入口实时测量通路，星链和框沿相距过远时只沿链活动。失焦或开启减少动态效果时暂停。

首次制作或从旧样例升级时，备好本地计划目录中的 Gemini 逐帧画稿，含 `concepts/gemini-touch-v1/`，在项目根目录执行下面的命令。按顺序导出图集、运行测试、录制深浅对照并核对每次切换的头部比例。只检查图集时可直接运行 `node scripts/waifu-visuals/gemini-registration.mjs`。最后启动预览。改动样例入口后重启预览服务，改动动作脚本后刷新页面即可。

```sh
node scripts/waifu-visuals/gemini-star-map.mjs --home-art
node --test --test-concurrency=2 scripts/waifu-visuals/gemini-home-policy.test.mjs test/waifu-gemini-home-browser.test.js test/waifu-gemini-ledge-browser.test.js test/waifu-ambient-browser.test.js scripts/waifu-visuals/gemini-touch-motion.test.mjs test/waifu-diorama-interaction-browser.test.js
node scripts/waifu-visuals/gemini-touch-demo.mjs
node scripts/waifu-visuals/gemini-registration.mjs --review
node scripts/gemini-home-preview.mjs
```

## Gemini · 睡醒回星

[浅色样例](http://127.0.0.1:4190/desk?theme=light) · [深色样例](http://127.0.0.1:4190/desk?theme=dark) · [逐帧播放器](../../../output/gemini-wake/Gemini.html) · [从翻上框沿到睡醒回星](../../../output/gemini-wake/Gemini-together.mp4)

准备好首页图集、框边小睡画稿和 `concepts/gemini-wake-v1/` 画稿后，运行 `node scripts/gemini-home-preview.mjs --wake`。猫猫从熟睡开始，18 秒后接回 A 点摆动，按 R 重播。运行 `node scripts/waifu-visuals/gemini-wake.mjs` 导出。有上一段的近景时同时生成 31 秒连播。

## Gemini · 框边小睡

[浅色样例](http://127.0.0.1:4189/desk?theme=light) · [深色样例](http://127.0.0.1:4189/desk?theme=dark) · [深浅同步播放器](../../../output/gemini-ledge/Gemini.html) · [首页实寸](../../../output/gemini-ledge/Gemini-native.gif)

准备好首页图集和本地 `concepts/gemini-ledge-v1/` 画稿后，运行 `node scripts/gemini-home-preview.mjs --ledge`。猫猫从 C 点爬到「时间分布」左上角，趴在袖口上睡觉。按 R 重播。运行 `node scripts/waifu-visuals/gemini-ledge.mjs` 导出 25 秒试演。[早期的 56 秒星链往返](../../../output/gemini-home/Gemini.mp4)保留作对照。

## GLM 扑光 · 103 张接入样例首页

[深浅同步播放器](../../../output/glm-pounce-home/GLM.html) · [深色全景](../../../output/glm-pounce-home/GLM-dark.mp4) · [浅色全景](../../../output/glm-pounce-home/GLM-light.mp4)

[深色样例](http://127.0.0.1:4186/?theme=dark) · [浅色样例](http://127.0.0.1:4186/?theme=light) · [交互与复现](glm-home/README.md)。按 R 重播。1920 × 1080 的首页中保持约 128 CSS px 站高。全景记录包含织带光流、模型及仓库框体。

## GLM 扑光 · 从浅眠到抱书（独立近景）

[离线播放器](../../../output/glm-pounce/GLM.html) · [深色](../../../output/glm-pounce/GLM-dark.mp4) · [浅色](../../../output/glm-pounce/GLM-light.mp4) · [前段连排](../../../output/glm-pounce/sheet.png) · [素材包](../../../output/glm-pounce/GLM-pounce.zip)

她戴着眼罩向左听，把眼罩推到额头，低头找光，再追着光向右扑。前 58 张接到校正版 45 张，全片 16 秒。播放器用「接点前」「接点后」定位到摊开手掌的两张画。按[素材说明](../../../output/glm-pounce/README.md)放好图集、织物背景和校正版，运行 `node scripts/waifu-visuals/glm-pounce.mjs` 再次导出。加 `--stage` 可重取深浅两种背景。

## GLM · 玻璃后面

[首页实寸与深浅对照](../../../output/glm-home/GLM.html)沿用通过校正的 45 张画。运行 `node scripts/glm-home-preview.mjs` 打开[可操作的样例首页](http://127.0.0.1:4182/?route=peek)。点书折返、摸耳朵和素材复现方法见[玻璃后面](glm-home/README.md)。

## GLM 扑空以后 · 从收手到抱书

运行 `node scripts/waifu-visuals/glm-recovery.mjs` 可导出 [8 秒试拍](../../../output/glm-recovery/GLM.html)、深浅底视频、GIF、透明画面与[摄影表](../../../output/glm-recovery/timing.json)。默认从本地计划目录读取 9 张图集，也可将素材包内的 `art` 目录作为第一个参数。导出使用 Playwright、Chromium 和 FFmpeg。画面按 24 fps 切换，站姿约 128 CSS px。播放器支持章节定位、逐画、半速和实寸。

[原版与校正版同速对照](../../../output/glm-corrected/GLM.html)共用原片的 192 帧时间表。保留 `output/glm-recovery` 和 `output/glm-corrected/art`，运行 `node scripts/waifu-visuals/glm-compare.mjs` 可重新生成[并排视频](../../../output/glm-corrected/GLM-compare.mp4)、透明帧和播放器。[校正记录](../../../output/glm-corrected/README.md)列出选用的画稿与仍可见的衔接问题。

### 看空掌与收手 · 两秒单独试拍

用 `node scripts/waifu-visuals/glm-palm.mjs <六格透明图集路径>` 导出[六张连续稿的离线试拍](../../../output/glm-portrait/GLM.html)。图集为 1536 × 1024 PNG，三列两行，从左到右逐行播放。不传参数时读取本地计划目录中的 `concepts/glm-empty-palm-cels-v1.png`。

## GLM 旧版 SVG 走位试验

运行 `node scripts/waifu-visuals/glm-cels/export.mjs`，打开[离线试拍](../../../output/glm-cels/GLM.html)。40 张画，4 秒，可选半速、实寸和按画号翻页。见[逐帧绘制与检查](../../../scripts/waifu-visuals/glm-cels/README.md)。

## GLM 扑光 · 旧版试演（已停止开发）

运行 `node scripts/glm-diorama-preview.mjs`，打开[动作试演](http://127.0.0.1:4181/dev/waifu-visuals/glm-diorama/index.html)、[原画对照](http://127.0.0.1:4181/dev/waifu-visuals/glm-diorama/index.html#compare)或[样例首页](http://127.0.0.1:4181/)。角色按 128 CSS px 站高设计。在近景里拖动黑书，观察她怎样折返把书捡回来。

运行 `node scripts/waifu-visuals/glm-diorama.mjs` 导出离线试演和五官对照图。操作、回放导出与制作经验见 [GLM 扑光说明](glm-diorama/README.md)。

## Qwen 环境背景

运行 `node scripts/qwen-ambient-preview.mjs`，打开 [真实 Waifu 页面预览](http://127.0.0.1:4179/)。预览使用独立的临时样例数据，沿用页面自身的明暗切换按钮。

左右素材分别锚定，在中央内容后方渐隐。左侧复用 Qwen 成就分享卡原图，右侧使用两张深浅织物图。两侧离线烘焙的光照图集按 12 FPS 自动循环播放。窗口失焦时暂停，重新获得焦点后继续，系统开启减少动态效果时显示静态织物。

可在 1920×1080、1366×768 和 960×900 的桌面窗口查看亮带、织纹、弧形包边，以及立绘和卡片间隙。

装有 FFmpeg 时，可用 `node public/dev/waifu-visuals/qwen-ambient/art/bake.mjs` 重烘左侧光照，用 `node public/dev/waifu-visuals/qwen-ambient/art/bake-right.mjs` 重烘右侧光照。

## Three.js 预览

运行 `npm ci` 和 `npm run visuals:serve`，通过 [Demo 首页](http://127.0.0.1:4178/dev/waifu-visuals-demo.html) 打开预览，也可以直接打开各页。

- [成就徽章](http://127.0.0.1:4178/dev/waifu-visuals/badge/) 保留开发对比，默认抛光倒角和 12 FPS。正式 Waifu 仅在已解锁等级的成就详情显示立体徽章与鼠标倾斜。
- [通知粒子](http://127.0.0.1:4178/dev/waifu-visuals/notice/) 可用固定的 12 FPS 模拟正式通知使用的双弧流光，也可对比开发候选星簇绽放。
- [成就分享卡](http://127.0.0.1:4178/dev/waifu-visuals/achievement-share/) 支持切换成就、中英文、深浅配色和全屏预览。角色背景包括 Qwen「折扇流光」、DeepSeek「洄游潮光」、ChatGPT「鳞间珠光」、Claude「夹页花信」、GLM「靛蓝织谱」、Gemini「风过星帘」、Kimi「折页小夜曲」和 Grok「王女越界」。

先选效果再回放，计数显示回放期间的真实绘制帧，包含开场和结束帧。每个效果有固定轨迹，粒子使用固定随机种子。浏览器实际帧间隔受刷新率和设备负载影响。

修改正式视觉源码后运行 `npm run visuals:build:runtime`，再提交生成的 Waifu 模块和共享 Three.js 文件。Waifu 在显示已解锁徽章或播放新成就通知时按需加载。

`visuals:serve` 调用 `visuals:build` 生成本地 Three.js 文件，再从 127.0.0.1 提供静态资源。该目录用于开发评审，Waifu 和 Lite 的发布入口均不引用它。
