# Waifu 视觉开发预览

## Qwen 环境背景

运行 `node scripts/qwen-ambient-preview.mjs`，打开 [真实 Waifu 页面预览](http://127.0.0.1:4179/)。预览使用独立的临时样例数据，沿用页面自身的明暗切换按钮。

左右素材分别锚定，在中央内容后方渐隐。左侧复用 Qwen 成就分享卡原图，右侧使用两张深浅织物图。两侧离线烘焙的光照图集按 12 FPS 自动循环播放。窗口失焦时暂停，重新获得焦点后继续，系统开启减少动态效果时显示静态织物。

可在 1920×1080、1366×768 和 960×900 的桌面窗口查看亮带、织纹、弧形包边，以及立绘和卡片间隙。

装有 FFmpeg 时，可用 `node public/dev/waifu-visuals/qwen-ambient/art/bake.mjs` 重烘左侧光照，用 `node public/dev/waifu-visuals/qwen-ambient/art/bake-right.mjs` 重烘右侧光照。

## Three.js 预览

### 成就分享卡校对台

从仓库根目录运行 `node node_modules/esbuild/bin/esbuild --servedir=public --serve=127.0.0.1:43766`，打开[中英对照](http://127.0.0.1:43766/dev/waifu-visuals/achievement-proof/#A12-silver)。也可在已有的静态预览服务中打开同一路径。校对记录按浏览器与端口保存在本地，可导出 Markdown。

「全部排版」按需生成 42 项成就的 96 组双语卡。点卡片进入对照，左右方向键切组，点大图看 960 × 1200 原图。A12 银章可检查主条件断字，A53 银章可检查出处。试排稿沿用正式标题、达成条件、引文、徽章及导出渲染器，固定示例日期和默认奖章角度，不访问用量库。皮肤使用静态配色，未采集首页实时玻璃背景和旋转状态。

「现版」采用 B 版。主条件、补充条件、引文、出处的基准字号依次为 54、38、31、24 px，字重为 700、550、400、350。主条件保持完整，补充条件另起一行，引文逐行居中，出处单独靠引文右端对齐。长文随标题分档缩小。确定字号后，引文和出处整体下移最多 24 px，底部保留至少 65 px。「字号对比」保留其他试排方案，B 版默认设置直接复用正式导出。疑点数来自本机字体下的逐字测量，留白、语义与审美仍需人工核对。

### 其他视觉预览

运行 `npm ci` 和 `npm run visuals:serve`，通过 [Demo 首页](http://127.0.0.1:4178/dev/waifu-visuals-demo.html) 打开预览，也可以直接打开各页。

- [成就徽章](http://127.0.0.1:4178/dev/waifu-visuals/badge/) 保留开发对比，默认抛光倒角和 12 FPS。正式 Waifu 仅在已解锁等级的成就详情显示立体徽章与鼠标倾斜。
- [通知粒子](http://127.0.0.1:4178/dev/waifu-visuals/notice/) 可用固定的 12 FPS 模拟正式通知使用的双弧流光，也可对比开发候选星簇绽放。
- [成就分享卡](http://127.0.0.1:4178/dev/waifu-visuals/achievement-share/) 支持切换成就、中英文、深浅配色和全屏预览。角色背景包括 Qwen「折扇流光」、DeepSeek「洄游潮光」、ChatGPT「鳞间珠光」、Claude「夹页花信」、GLM「靛蓝织谱」、Gemini「风过星帘」、Kimi「折页小夜曲」和 Grok「王女越界」。

先选效果再回放，计数显示回放期间的真实绘制帧，包含开场和结束帧。每个效果有固定轨迹，粒子使用固定随机种子。浏览器实际帧间隔受刷新率和设备负载影响。

修改正式视觉源码后运行 `npm run visuals:build:runtime`，再提交生成的 Waifu 模块和共享 Three.js 文件。Waifu 在显示已解锁徽章或播放新成就通知时按需加载。

`visuals:serve` 调用 `visuals:build` 生成本地 Three.js 文件，再从 127.0.0.1 提供静态资源。该目录用于开发评审，Waifu 和 Lite 的发布入口均不引用它。
