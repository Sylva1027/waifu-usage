# 重建和复验

## 本机工程

仓库只提供实验代码与台账。复验依赖工作站上的 `authoring/Use-ProjectStorage.ps1`、原始工程和历史结果。下文回环地址与浏览器参数记录当时的采样环境，需另备旧试演服务，预览页面和服务未随代码提交。

复验环境为 Windows、PowerShell 7、Node 26.13.0、esbuild 0.28.2、Blender 4.5.17 LTS、Python 3.12.14、NumPy 2.3.5。视频支线另用 FFmpeg 和 ffprobe。运行命令前进入项目根目录。独立 ZIP 只依赖 Node 内置模块和浏览器。完整三维重建额外需要未入库的 Blender 母版、形变缓存、项目的 G 和 F 工程、P9 与 T1 归档以及项目内工具。原始资产不随示例发布。

```powershell
. ./authoring/Use-ProjectStorage.ps1
$lab = './scripts/waifu/motion-lab'
. "$lab/Use-Lab.ps1"
& "$lab/Build.ps1" -Target Check
```

[Use-Lab.ps1](../../../scripts/waifu/motion-lab/Use-Lab.ps1) 自动找到本机原始工程和工具。需要迁移时先指定 `WAIFU_T1`、`BLENDER`、`MOTION_PYTHON` 进程变量。中间件在 `output/motion30`，可编辑工程与只读输入的镜像在 `authoring/visualizations/motion30`，均在 E 盘。

## 重新编译 Gemini

```powershell
& "$lab/Build.ps1" -Target Direct -Run controls -Jobs 4
& "$lab/Build.ps1" -Target Gemini -Run clean -Jobs 3
Invoke-MotionPython reproduce clean controls
```

- `Direct` 是后续制作的推荐路径。它在隔离输出中采集运动控制、关节和引导数据，跳过旧版描线序列、中间见证点及一部分实验包。生成基础、扩展、整分钟三个实体包及两个增量补丁。旧角色的缓存输入仍不可缺少。此处验证了目标包与完整路径相同。没有把重建过程说成完全没有点缓存。
- `Gemini` 同时保留中间精度实验、逐项校验和可编辑原型。包含 `Source → Fit → Base → Extras → Pencil → Atelier`。`Repack` 使用已导出附加片段重新构造基础包和扩展包。单独执行阶段时传同一个 `-Run`。命名未用过的运行目录可从空输出开始。命名相同则复用已有输入，运行日志分别保存在 `output/motion30` 下。
- 本机 `clean` 用独立阶段构建并在修正线程数后重包。`controls` 一次从独立目录完成。`reproduce.py` 展开每个文件，重新计算长度及 SHA-256，再与默认结果比较。两条路径分别核对 8 和 5 份实体文件。不同 BLAS 归约顺序可能给出等价但符号相反的成对模式，脚本固定分解阶段的线程数。异机仍应重新比较误差与包体。
- `-Run` 把输出放到两处 `rebuilds/<名称>`。
- 旧资产重建期间的盘耗远高于最终成品。完整路径的镜像和结果合计约 10.4 GB，简化路径约 9.1 GB。本次 GLM 独立 MDD 参考就有 75,348,862,200 B。保留充分的临时空间。重做 GLM 或所有分支时建议至少留出 110 GB，具体以要保留的候选数量为准。部件改版的独立工作流见 [制作方法](04-authoring.md)。

## 对照采样与浏览器

验证工具在 [web](../../../scripts/waifu/motion-lab/web/)。下面示例针对主实验目录，已经有原始输入与完整结果时可直接用。另做复验时换新的 `run` 或 `trace` 名称，避免覆盖现有记录。保持桌面前台和相同的视口、缩放、主题与设备像素比。单独运行耗时项目，等待页面标为完成或文件中 `done` 变为真。不同页面的提交次数和三维吞吐量是不同指标。

```powershell
& "$lab/Build.ps1" -Target Exposure -Jobs 4
& "$lab/Build.ps1" -Target InkCheck -Jobs 4
```

两项分别导出独立的偏移时间参考与面部曲线网格。旧版和新版面部用同一份参考。浏览器验证页在 `http://127.0.0.1:4819/lab/qa.html?`，后接下表参数。完成后用右列命令分析。数据落在 `$env:MOTION_OUT/checks`。轴向命名 `axis` 是旧版渲染参考在对照脚本中的内部键名。

|试验|查询参数|本地汇总|
|---|---|---|
|原时刻像素|`check=quality&all&bounds&run=library-v9&p9&uses=opal&exact&cold=library-v9`|`Invoke-MotionPython image_stats library-v9`|
|独立身体投影|`check=witness&run=probe10&modes=opal&exact`|`Invoke-MotionPython score probe10 opal` 和 `Invoke-MotionPython exposure probe10 opal`|
|新动作投影|`check=witness&run=catalog-opal&modes=opal-plus&extra&exact`|`Invoke-MotionPython score catalog-opal opal-plus`|
|剪辑接头双向像素|`check=cuts&run=cuts-v9&use=opal-plus`|查看 `summary` 与 `unavailable`|
|轻播放器对照|`check=parity&run=opal-parity&use=opal-plus`|查看 JSON 的 `summary`|
|相机边界|`check=framing&run=framing-v9&use=opal-plus`|`Invoke-MotionNode framing library-v9 framing-v9`，默认只校验|
|取样图|`check=plates&run=plates4&exact`|`checks/plates4-*.bin` 为 PNG|
|新角色和书|`check=pilot-test&run=book3&book`|移除 `book` 参数，另命名测试信件|
|部件|`check=kit-test&run=kit3&play&poster`|另看 `author-budget.md`|
|GLM 全索引|`check=glm-test&run=glm-ocean-all&use=ocean&all`|先执行 `& "$lab/Build.ps1" -Target GLM -Jobs 4`|

首页的根地址后接 `/?mode=realtime&skin=gemini&theme=dark&`，再加一行参数。对照旧版把 `variant` 改为 `fast`，用新的输出名。旧版与新版本应保持同一个种子。额外改变主题或尺寸时须另设对照组。

```text
variant=opal&layout=desk&prime=0&release=1&seconds=121&trace=opal30&cold=opal30&bundled&wide&primeAir&glmPack=ocean
variant=opal&glmPack=ocean&bundled&primeAir&wide&trace=opal-run&seconds=960&release=1&long&journal&cold=opal-run
variant=opal&glmPack=ocean&bundled&primeAir&wide&trace=opal-retry&seconds=32&release=1&testLoss=1,180,340,591
variant=opal&glmPack=ocean&bundled&primeAir&wide&trace=opal-hands&seconds=65&release=1&steps=tap,cancel,place,long,shake,theme,glm,gemini,theme,idle&inputs
variant=opal&glmPack=ocean&bundled&primeAir&wide&trace=opal-spring&seconds=65&release=1&steps=tap,cancel,place,long,shake,theme,glm,gemini,theme,idle&inputs&spring
variant=opal&layout=desk&bundled&wide&primeAir&trace=fall-old-short&flight=short&oldFlight=1&flightBatch=0&release=1&seconds=6
variant=opal&glmPack=ocean&bundled&primeAir&wide&trace=lag-free&seconds=40&release=1&layout=desk&testGap
variant=opal&glmPack=ocean&bundled&primeAir&wide&trace=lag-pace&seconds=40&release=1&layout=desk&testGap&pace
variant=opal&glmPack=ocean&bundled&primeAir&wide&trace=opal-light&seconds=123&release=1&cold=opal-light
variant=opal&glmPack=ocean&bundled&primeAir&wide&trace=opal-center&seconds=65&release=1&steps=tap,cancel,place,long,shake,theme,glm,gemini,theme,idle&inputs&spring&center
variant=opal&glmPack=ocean&bundled&primeAir&wide&spring&center&pace&layout=desk&cold=opal-profile&release=1&seconds=121&trace=opal-profile
variant=fast&launch=0&choice=opal&prefix=fresh&trace=fresh-0-fast&cold=fresh-0-fast&release=1&seconds=3&bundled&primeAir&wide
```

```powershell
Invoke-MotionPython analyze desk24 opal30
Invoke-MotionPython sustained desk24 opal30 hour-final opal-run opal-retry opal-hands opal-spring opal-center
Invoke-MotionPython air_cost opal-hands opal-spring opal-center
Invoke-MotionPython trajectory
Invoke-MotionPython recovery
Invoke-MotionPython sustained lag-free lag-pace opal-light
Invoke-MotionPython sustained opal-profile
Invoke-MotionPython analyze desk24 opal-profile
Invoke-MotionPython startup fresh
```

`layout=desk` 固定了原控制器看到的承托面，便于复核行为序列。`long` 保存长时间记录，`journal` 分段卸下逐帧日志，额外记录页面定时器与独立工作线程。`sustained.py` 会把各块拼回完整序列。`steps` 是对合成输入的可重复压力测试。`launch` 交叉重载 32 次，交替原版和目标包。这些参数只用于有记录的本机评测。单独使用 `trace` 也会写出时间、部件名和统计，务必给试验取新名称。

`inputs` 增加请求姿势、相对时刻、摆角、速度与可用标记。`spring` 开启 30 Hz 摆角采样对照。再加 `center` 则预测半个显示间隔后的摆角。`flightBatch=0` 会依次运行短落和深落的修复前后四个案例，重载前一个页面会写入自己的日志，等待 `fall-new-deep.json` 中 `done` 为真。`oldFlight` 只用于还原之前的位置取整问题。`trajectory.py` 会交叉校验每个分支的输入、步号和起落时刻。

`hour-final` 为先前 wax 的一小时原始记录，`opal-run` 是位置修复前的第九轮长测。复跑时须分别标记版本和输出名，以免误把新版日志当成历史结果。

`opal-light` 要在根地址把 `theme=dark` 换成 `theme=light`，确保主题只指定一次。也可在 `opal-hands` 的原参数后加 `&sequence=0` 依次运行两次输入、一次恢复、两次计时中断、一次浅色前台测试和一次半帧预测的输入测试。`web/sequence.mjs` 定义了这七个固定名称和顺序。若需要另存一组，用独立的实验输出目录启动服务。`testGap` 只让角色调度主动错过四段回调，不阻塞浏览器或其他应用。`pace` 允许每个计划间隔最多缩短 3% 来恢复相位，暂停后不追赶。

## 其他候选与总体检查

视频使用老一轮 `mint` 作为同源参考，需保留这组包。浏览器运行 `check=record&run=films&use=mint&reels=swing,dream,jump,sit,pet,lift,mount,walk,land`。会产生约 4.93 GB 的 RGBA 数据。然后执行编码。

```powershell
$clips = 'swing,dream,jump,sit,pet,lift,mount,walk,land'
$modes = 'tiny,local,swap,near,studio,inspect,av1,av1hq,av1small'
Invoke-MotionPython video films $clips $modes 2
```

同一页面改为 `check=video&run=video-all&use=mint&reels=swing,dream,jump,sit,pet,lift,mount,walk,land&opts=tiny,local,swap,near,studio,inspect,av1,av1hq,av1small`。完成后 `Invoke-MotionPython video_stats video-all`。首次编码和解码时间与机器有关，测试时不要同时运行 Blender 重建。

GPU 对照需要 NVIDIA 板卡计数器。按下列命令在另一个前台终端采样，在 Codex 内置浏览器访问 `http://127.0.0.1:4819/?mode=realtime&skin=gemini&theme=dark&off=1&matrix=0&prefix=power&trace=power-0-off&release=1&seconds=90`。依次检查隐藏角色、P9、fast、mint，再逆序。要换 opal，改用独立输出名、`prefix` 和起始 `trace`，带 `choice=opal&bundled&primeAir&wide`，并给汇总脚本第三个参数 `opal`。两组都取各场首个角色帧之后 15 到 50 秒的窗口。无角色时使用第一次记录的界面变更。

```powershell
& "$lab/Measure-Session.ps1" -Name gpu-paired -Seconds 790
Invoke-MotionPython power gpu-paired power
```

```powershell
Invoke-MotionPython verify_results --artifacts
Invoke-MotionPython verify_results
Invoke-MotionPython report
```

`verify_results.py` 依赖本轮实验目录和命名。第一行检查独立示例、重建记录及部件结果。第二行还会检查逐帧对照、扩展动作、上下文恢复、行为匹配、启动和长测。长测单列全部停顿，不用短测通过替代。`report.py` 从保留的各历史候选结果导出统计，默认写到实验输出目录，加 `--public` 才会重写文档目录下的 [measurements.json](measurements.json)。完整研究记录依赖所有历史实验，不会由只编译一次 Gemini 自动产生。

## 离开原工程后复算

解压本机导出的 `Waifu-Motion-Measurements.zip` 后，在解压根目录执行 `python scripts/waifu/motion-lab/replay.py`。只用 Python 标准库，不会导入项目模块、访问网络或修改数据。`SHA256SUMS.txt` 校验包内内容，`output/motion30/observations` 内的 CSV 分别保留 13,458 个索引的逐帧统计、两组时钟对照、深浅色与两组长测、四次落地输入以及回调缺口实验。程序逐行重算帧率、插值分位数、时间相位、行为顺序、图像误差和轨迹二阶差分。原包大小取自本机实测台账，新包直接读取并核对摘要。CSV 不含用量读数。

要从已完整运行全部实验的工作站重新导出研究包，执行 `& "$lab/Build.ps1" -Target Review`。这会汇总现有测量、更新研究文档的台账、生成可携带数据、构造归档并运行独立复算。`Review` 与 `All` 分开，避免重新编译时把新结果和历史现场混为一组。

## 这次实验在本机保留了什么

以下是 20:59 UTC 的快照，最后的打包与复算还会增加少量文件。原工程和下列新目录互相隔离。`output/motion30` 约 115.75 GB，`authoring/visualizations/motion30` 约 22.35 GB。这里包含多个被淘汰的整库版本、独立对照素材、数值证据和两次冷重建。用户使用单一版本只需要相应成品。

|位置|用途|
|---|---|
|[output/motion30/exhibit](../../../output/motion30/exhibit/)|独立预览、对比图、首页使用的 Worker|
|[output/motion30/portable](../../../output/motion30/portable/)|独立播放器与真实分发包|
|[output/motion30/checks](../../../output/motion30/checks/)|实测数据，含全库图像统计、投影、原始视频输入和运行轨迹|
|[authoring/visualizations/motion30/props](../../../authoring/visualizations/motion30/props/)|可继续创作的 Blender 工程和改版试验|
|[authoring/visualizations/motion30/mirror](../../../authoring/visualizations/motion30/mirror/)|本次独立主镜像，按 G 工程的校验记录读取和复制|
|[两个独立重建镜像](../../../authoring/visualizations/motion30/rebuilds/)|`clean/mirror` 和 `controls/mirror` 共 2,048 个文件，合计 14,094,393,498 B，与主镜像的对应输入逐文件相同|
|[GLM 对照缓存](../../../output/motion30/glm/mdd/)|本次从 study17 的生成器导出 62 个参考段，共 75,348,862,200 B。独立再生成 44-787 段，SHA-256 相同|

[scratch.py](../../../scripts/waifu/motion-lab/scratch.py) 复核重复镜像和 GLM 参考段，在 [scratch-audit.json](../../../output/motion30/scratch-audit.json) 留有每个文件的大小和摘要。两套额外镜像及 GLM 参考缓存合计 89,443,255,698 B。该清单脚本本身只读取并验证现有文件、生成独立样本及记录，未提供自动删除流程。
