# GLM 全身、头部与半身 · Blender 三渲二试作

以[抱书原画](../../../docs/plans/2026-12-15-waifu-diorama/concepts/glm-chibi-v1.png)验证同一颗头在不同角度的辨识度。这里沿用原画的歪头、半眯眼和笑意。日常待机表情还要另定。侧面、耳后和后发由单幅原画推定。

## 查看

[美术精修三栏对照](../../../output/glm-head/polish/GLM-Compare.png) · [细节放大](../../../output/glm-head/polish/GLM-Details.png) · [前后版本同角度切换](../../../output/glm-head/polish/GLM-Full.html) · [精修复拍说明](#复拍精修版本)

[精修前全身对照](../../../output/glm-head/full/GLM-Compare.png) · [八个朝向](../../../output/glm-head/full/GLM-Angles.png) · [转台视频](../../../output/glm-head/full/GLM-Orbit.mp4) · [拖动查看](../../../output/glm-head/full/GLM-Full.html) · [全身工程复现](#全身抱书立姿)

最新的[固定镜头半身试演](#固定镜头半身试演--书页外的声音)把下列头部测试合到了同一套控制里。[播放主片](../../../output/glm-head/reading/v2/GLM-Reading.mp4) · [逐帧查看](../../../output/glm-head/reading/v2/GLM-Reading.html)

- [同角度并排图](../../../output/glm-head/GLM-Comparison.png)保留原画衣领，左右等比例裁切。
- [离线对照页](../../../output/glm-head/GLM-Head.html)支持并排、滑动、同步放大、背景切换和六个渲染视图。首页实寸按照原画有效站高 1420 像素缩放至 128 CSS 像素，头部也按这个倍率缩放。
- [多角度及白模](../../../output/glm-head/GLM-Views.png)和 [8 秒环绕](../../../output/glm-head/GLM-Turntable.mp4)用同一个模型。影片由正交相机绕静止头部一周生成。
- [Blender 工程](../../../output/glm-head/GLM-Head.blend)可独立打开。默认相机为原画角度，F12 使用 Cycles 渲染。另存后再编辑，以免脚本重建时覆盖改动。

## 实现和检查

`studio.py` 把画稿坐标和单独设计的深度转换到三维空间。每 100 个原画像素对应一个 Blender 单位。原画相机水平偏转 14°，滚转 16°。正面相机固定竖直，便于独立检查脸型。

- `face.py` 放样额头、脸颊和下巴，眼珠、睫毛、腮红和嘴角沿脸部曲面排布。眼睛目前为固定表情的曲面结构。
- `hair.py`、`ears.py` 分别生成有厚度的发束与狐耳。侧后方用内层鬓发连接前发和后发。
- `mask.py`、`bells.py` 生成眼罩、两层褶边、缎带、胸针式方扣和开槽双铃。头、左右耳、眼罩、蝴蝶结与铃铛组合有各自的父级空物体。
- 在网格顶点中存储颜色，用视角相关的描边和曲线表现线稿。白模用材质覆盖检查体块，原画仅用于对照页和对照图。工程无需外部图像。
- 沿水平方向检查眼尾、铃铛与鼻尖的遮挡，绕到背后检查耳根和后发。放大后仍可见原画笔触与模型发丝、耳毛、褶边的差异。本轮没有身体、面部绑定和首页运行时改动。

## 复现

在仓库根目录运行。此处使用本次工作区解压的 Blender 4.5.17 LTS、项目的浏览器运行环境和 FFmpeg。生成物位于本地 `output/glm-head/`，不随项目发布。

```powershell
$blender = 'output/glm-head/tools/blender-4.5.17-windows-x64/blender.exe'
$src = 'scripts/waifu-visuals/glm-head'
$out = 'output/glm-head'
& $blender -b --factory-startup -t 12 --python-exit-code 1 --python "$src/model.py" -- --views portrait,front,quarter,profile,rear,clay --samples 16 --size 200 --dir renders --save
node "$src/compare.mjs"
node "$src/boards.mjs"
```

下面的脚本重新打开保存的工程，先渲染一张用于复核的 `work/reopen.png`，再渲染 240 个相机角度。录制不会改写工程。

```powershell
& $blender -b "$out/GLM-Head.blend" -t 12 --python-exit-code 1 --python "$src/turntable.py"
ffmpeg -v error -y -framerate 30 -start_number 0 -i "$out/orbit/%04d.png" -frames:v 240 -vf "scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p" -c:v libx264 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -crf 15 -preset medium -movflags +faststart "$out/GLM-Turntable.mp4"
```

## 头部动作试演 · 循声

[视频](../../../output/glm-head/GLM-Motion.mp4) · [逐帧检视页](../../../output/glm-head/GLM-Motion.html) · [独立动画工程](../../../output/glm-head/GLM-Motion.blend)

从静态工程出发，做一次 8 秒的听声、移视、转头和回望。固定正交相机，1200 × 800，30 fps。第 241 帧是第 1 帧在下个循环中的位置，影片只编码第 1–240 帧。检视页支持左右方向键步进、空格播放、半速和实寸。开场、收尾沿用抱书图的神态。

| 帧 | 检查重点 |
| --- | --- |
| 21–34 | 快速眨眼。观察上眼睑下行和下眼睑轻提，高光应随遮挡消失 |
| 40–60 | 画面左耳先转向，视线跟进，头部最后跟上 |
| 60–118 | 以颅底为支点转头，耳尖微动。观察双铃的挂点与发梢滞后 |
| 132–157 | 慢眨眼。检查向左看时的虹膜边线是否被眼睑盖住 |
| 162–240 | 另一只耳朵抬起，视线和头部依次转回，检查循环衔接 |

`GLM • Head` 的自定义属性中，`Blink L` 和 `Blink R` 控制画面左、右两眼开合，`Look left` 从原画视线移动到左侧。虹膜与高光沿眼部曲面移动，实体眼睑负责遮挡。转头、左右耳和吊铃各有独立的旋转支点。双铃、发梢及缎带的跟随运动按现有转头轨迹预计算。修改转头节奏后需重新运行生成脚本来同步这些动作。

保留两个检查。首先让所有表情通道的关键帧都用浮点数，整数端点会让 Blender 将中间值取整。其次重新打开工程，逐帧比较驱动器结果和控制值，检查颈部支点、模型缩放及循环端点。此测试尚未涉及可见颈肩与身体连接。

在仓库根目录、生成静态工程后运行下面的命令。

```powershell
$blender = 'output/glm-head/tools/blender-4.5.17-windows-x64/blender.exe'
$src = 'scripts/waifu-visuals/glm-head'
$out = 'output/glm-head'
& $blender -b "$out/GLM-Head.blend" --python-exit-code 1 --python "$src/motion.py" -- --save
& $blender -b "$out/GLM-Motion.blend" --python-exit-code 1 --python "$src/check-motion.py"
& $blender -b "$out/GLM-Motion.blend" -o '//motion/####' -s 1 -e 240 -a
ffmpeg -v error -y -framerate 30 -start_number 1 -i "output/glm-head/motion/%04d.png" -frames:v 240 -vf "scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p" -c:v libx264 -g 30 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -crf 14 -preset medium -movflags +faststart output/glm-head/GLM-Motion.mp4
node "$src/motion-viewer.mjs"
```

## GLM 斜侧与正侧 · 水平转台

[同角度前后对照](../../../output/glm-head/profile/GLM-Sides.png) · [可拖动对照页](../../../output/glm-head/profile/GLM-Profile.html) · [12 秒转台](../../../output/glm-head/profile/GLM-Profile.mp4) · [独立工程](../../../output/glm-head/profile/GLM-Profile.blend)

以原静态工程为基准，每隔 3° 用等焦距、等机位分别渲染一对图。离线页支持左右拖动、方向键逐档、Shift 加方向键跨 15°、双击切换特写。建议在 36° 到 60° 之间来回看远眼、脸侧发束、扣饰与眼罩的遮挡，转到 90° 时再看鼻尖、下颌和双铃。

- 重建耳廓与内耳绒毛，补上耳下到颈侧的发束。扣饰的垫片收在 Z 后，双铃各绕自己的吊环转动。
- 颧颊、鼻尖及眼部用 Blender 形态键随观察角度修形。虹膜、眼白和眼线沿同一组脸部截面移动。远眼转至脸缘时逐渐被轮廓遮挡。
- `Orbit • azimuth` 上的 `Angle` 同时驱动正交相机和修形。第 1、181 帧为正面，第 91 帧向右 90°，第 271 帧向左 90°，第 361 帧仅用于闭环检查。直接移动其他相机不会触发修形。此轮只覆盖水平左右 90°，俯仰、背面和表情叠加留待单独验证。原「循声」工程不变。

先在仓库根目录按上文生成静态工程，再运行以下命令。

```powershell
$blender = 'output/glm-head/tools/blender-4.5.17-windows-x64/blender.exe'
$src = 'scripts/waifu-visuals/glm-head'
$out = 'output/glm-head'
& $blender -b "$out/GLM-Head.blend" --python-exit-code 1 --python "$src/profile.py" -- --baseline --folder before
& $blender -b "$out/GLM-Head.blend" --python-exit-code 1 --python "$src/profile.py" -- --save --folder after
& $blender -b "$out/profile/GLM-Profile.blend" --python-exit-code 1 --python "$src/check-profile.py"
& $blender -b "$out/profile/GLM-Profile.blend" -o '//frames/####' -s 1 -e 360 -a
ffmpeg -v error -y -framerate 30 -start_number 1 -i output/glm-head/profile/frames/%04d.png -frames:v 360 -vf "scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p" -c:v libx264 -g 30 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -crf 14 -preset medium -movflags +faststart output/glm-head/profile/GLM-Profile.mp4
node "$src/profile-viewer.mjs"
node "$src/profile-board.mjs"
```

## 固定镜头半身试演 · 书页外的声音

[主片](../../../output/glm-head/reading/v2/GLM-Reading.mp4) · [半速复看](../../../output/glm-head/reading/v2/GLM-Slow.mp4) · [三段同速对照](../../../output/glm-head/reading/v2/GLM-Takes.mp4) · [离线逐帧与深浅实寸](../../../output/glm-head/reading/v2/GLM-Reading.html) · [主片工程](../../../output/glm-head/reading/v2/GLM-Reading.blend)

主片共 180 帧，30 fps。第 181 帧只校验循环。播放器支持空格、左右键、Home、End、四分之一速和半速。点击「耳动」「转头」「眨眼」直接定位。每个朝向都用三维模型独立渲染。另两份工程为[向右听](../../../output/glm-head/reading/v2/Reverse.blend)和[转到一半收回](../../../output/glm-head/reading/v2/Interrupted.blend)。

| 帧 | 检查内容 |
| --- | --- |
| 1–30 | 视线扫过书页，嘴角放平，手指扣住封面。书上的 Z 和双铃保持在各自一侧 |
| 31–48 | 耳尖先动，眼神离开纸面，双手继续托书 |
| 49–88 | 颅底、颈根与胸廓分担转向。近 55° 时看远眼消失、鬓发和衣领的遮挡 |
| 89–112 | 第 101 帧斜侧闭眼。看虹膜高光、眼线和双铃的余摆 |
| 113–180 | 先移视再回头，书和衣袖逐渐停稳，最后接回开头 |

`prepare-reading.py` 读取侧脸工程，保留颧颊、发饰和耳朵的修形。观察方向投到头部局部坐标后驱动 `Angle`，相机脱离转台。`reading_eyes.py` 采样原眼睑，补全原画里被眼睑遮住的虹膜，用两侧一致的瞳孔和高光位置重新计算透视。眼眶在头骨坐标中固定，沿脸颊横截面反解曲面深度。每个转角有七档水平视线，每档分别计算平视和下视。侧转时眼白、眼睑和虹膜统一按鼻梁与脸缘的遮挡收起。只编辑 `GLM • Head` 的 `Look left`、`Look down`、`Blink L`、`Blink R` 和 `Focus` 即可控制表情。眼睑开合和视线均取 0 至 1。

[初版主片](../../../output/glm-head/reading/GLM-Reading.mp4)与新版使用相同机位和动作计时。可看[同速面部对照](../../../output/glm-head/reading/v2/GLM-Face-Compare.mp4)或[第 1、63、81 帧并排图](../../../output/glm-head/reading/v2/GLM-Face.png)。检查 59–74 帧远眼被遮住的过程、101 帧闭眼和 113–135 帧的回转。新版在头转到位后收回眼球的偏转，保持注视直到回看书页。

`reading_skin.py` 用脸部网格的局部坐标采样肤色。脸、上下眼睑共用一个材质节点组，按面颊宽度、表面深度和高度计算暖色渐变、腮红与下颌反光。只给脸部轮廓加描线。切换视角时不要在原画的单侧烘入亮边。

`reading_costume.py` 建模衣领、蝴蝶结、袖口、腰饰、双手、精装书与书签。本段双手与书保持同一握姿，袖子跟随胸廓，袖口遮住腕部的小幅相对位移。换手、翻页、走动时的手臂求解还要另做。`reading.py` 从动画轨迹估计吊点加速度，烘焙双铃、缎带与长发跟随。修改节奏后重新构建随动。当前是腰部以上的固定机位试演，背面、全身承重和实时材质未在此轮验证。

### 复现和检查

沿用上文的 `$blender`、`$src`、`$out`。先生成 `profile/GLM-Profile.blend`。播放器另读取 `output/glm-routine/qa/combo-glmdark.png` 与 `combo-glmlight.png` 两张既有桌面截图，将半身透明帧放在右下角。相机宽 1160 个设计单位，实寸宽度为 1160 × 128 ÷ 1420 CSS px。小窗只用于缩小检查，不修改首页调度。对照视频的中文标题用 Windows 微软雅黑。

```powershell
$reading = "$out/reading/v2"
& $blender -b "$out/profile/GLM-Profile.blend" --python-exit-code 1 --python "$src/prepare-reading.py"
$shots = [ordered]@{ listen = 'GLM-Reading'; other = 'Reverse'; hesitate = 'Interrupted' }
foreach ($take in $shots.Keys) {
    $sampleCount = if ($take -eq 'listen') { 12 } else { 8 }
    & $blender -b "$reading/Rig.blend" --python-exit-code 1 --python "$src/reading.py" -- --take $take --samples $sampleCount --save
    $file = "$reading/$($shots[$take]).blend"
    & $blender -b $file --python-exit-code 1 --python "$src/check-reading.py"
    & $blender -b $file --python-exit-code 1 --python "$src/measure-sockets.py"
    & $blender -b $file -o "//$take/####" -s 1 -e 180 -a
}
node "$src/reading-video.mjs"
node "$src/reading-viewer.mjs"
```

初版仍在 `output/glm-head/reading/`。有初版主片 PNG 序列时，视频脚本额外导出同速新旧对照。若有初版工程，`measure-sockets.py` 会用相同帧比较两版。它逐帧把眼白网格的顶点均值换到头骨坐标，按成片比例换算横向极差，排除头部转动和瞳孔主动移视。只统计绝对转角不超过 40° 的帧，避免把远眼收进轮廓的动作当作漂移。

| 试演 | 纳入帧数 | 初版左右眼极差（px） | 修正后左右眼极差（px） |
| --- | ---: | ---: | ---: |
| 左转 | 120 | 32.14 / 10.65 | 1.60 / 0.05 |
| 右转 | 120 | 5.00 / 16.87 | 0.12 / 1.18 |
| 中途回头 | 180 | 20.30 / 7.45 | 0.65 / 0.03 |

`check-reading.py` 重新打开三段工程，逐帧检查相机、头部缩放、角度、眼睑与移视权重、瞳孔与虹膜的投影中心距离、眼睑和脸颊共用的肤色节点组、颈部支点、双铃绳端、手和书的相对变换，以及循环首尾。形态键数值通过后还要看实际渲染。额外的 25 个朝向各拍三种开合，共 75 张。可用下面的命令复拍，并抽取原「循声」11 个时刻的机位、头部、耳朵、眼神和眨眼来对比。复拍不转移原片的嘴角表情和挂饰随动。

```powershell
& $blender -b "$reading/Rig.blend" --python-exit-code 1 --python "$src/proof-reading.py" -- -90 -75 -60 -57 -54 -51 -48 -45 -42 -39 -36 -30 0 30 36 39 42 45 48 51 54 57 60 75 90
& $blender -b "$out/GLM-Motion.blend" --python-exit-code 1 --python "$src/replay-listening.py"
& $blender -b "$reading/Rig.blend" --python-exit-code 1 --python "$src/replay-listening.py"
```


## 全身抱书立姿

从修正眼眶与下颌肤色的 `reading/v2/Rig.blend` 复制出独立工程。旧半身镜头继续使用原来的打开书本和动作曲线。新工程仅作站姿验证，头颈、肩臂、双脚和裙摆的全身动画控制在 2.3 处理。

| 文件 | 用途 |
| --- | --- |
| [GLM-Embrace.blend](../../../output/glm-head/full/GLM-Embrace.blend) | 重现歪头、侧看、合上书与交错站位。左右手在书面上有高低差。原画对照分别按透明轮廓的耳尖到鞋底等高缩放，保持各自比例 |
| [GLM-Full.blend](../../../output/glm-head/full/GLM-Full.blend) | 扶正头部的固定抱书站姿。144 帧，24 fps，相机绕模型一圈。第 145 帧只校验闭合。背面时两侧修形平滑归零，避免角度跨过 ±180° 时耳朵和铃铛换位 |
| [GLM-Full.html](../../../output/glm-head/full/GLM-Full.html) | 离线并排与转台。拖动或左右键转动，空格播放和暂停，可切换深浅底 |

`full_wardrobe.py` 沿用领口和泡泡袖，另建前臂、手、书、腰胯、腿、鞋和裙子。白色围片、双层波浪边、银链、宝石与刺绣沿钟形裙面布置。鞋跟和前掌各自有接地面，鞋底最低点统一在 Blender Z = −10.31。`full_locks.py` 补两侧卷曲和后发。额外的抱书对照姿势由 `full_portrait.py` 写在单独的工程里。侧面、后发和腰后结构依据单幅正面原画补画。

`full_tail.py` 在骨盆下建立 `Tail · FK`。打开叠加层，在大纲视图选中它并进入姿态模式，依次转动 `Brush.01` 至 `Brush.10`。固定端 `Sacrum` 不参与变形。尾巴主体和 39 束外毛共用保持体积的骨架修改器。沿每个横截面给相邻两节分配平滑权重。重开文件后分别将第 1、5、10 节绕局部 X 轴转动 7°，检查骨节连续、尾尖跟随与复位，再平移骨盆确认没有重复变换。这一项只验证骨骼和权重。自动随动、衣裙碰撞和尾巴包身仍需实拍检查。

### 复拍全身

使用本页上方的 PowerShell 7 变量和已经生成的阅读头部，配合 Blender 4.5、FFmpeg、Node 及本仓库的浏览器截图环境。

```powershell
$full = "$out/full"
& $blender -b "$out/reading/v2/Rig.blend" --python-exit-code 1 --python "$src/full.py" -- --views "" --save
& $blender -b "$full/GLM-Portrait.blend" --python-exit-code 1 --python "$src/full_portrait.py"
foreach ($name in "GLM-Full","GLM-Embrace") {
    & $blender -b "$full/$name.blend" --python-exit-code 1 --python "$src/check-full.py"
}
& $blender -b "$full/GLM-Full.blend" -o '//orbit/###' -s 1 -e 144 -a
node "$src/full-media.mjs"
node "$src/full-boards.mjs"
```

`full-media.mjs` 检查每帧透明边界，导出视频、离线转台和对照页。`full-boards.mjs` 从原画和原始透明帧输出两张静态图，再用浏览器离线验证播放、键盘、拖动和逐帧解码。用 `--views match,0,45,90,180` 可在组装阶段检查草图，交付图从保存的工程重开渲染。

## 全身美术精修 · 2.2 后

[原画、精修前和精修后](../../../output/glm-head/polish/GLM-Compare.png) · [局部放大](../../../output/glm-head/polish/GLM-Details.png) · [八面图](../../../output/glm-head/polish/GLM-Angles.png) · [离线同角度切换](../../../output/glm-head/polish/GLM-Full.html)

`full/` 保存原始立姿。`polish.py` 在后台分别读入原版抱书工程与转台工程，所有成品写入同级 `polish/`。沿用原有机位、表情、角度修形和尾巴骨链。2.3 全身绑定暂停。两份精修工程分别保留歪头错步和直立抱书，侧后方的发量和尾毛方向仍由单幅原画推定。

- `polish_porcelain.py` 把高光画在眼球和睫线已有的曲面上，耳廓、耳心和睡眠眼罩的两层花边各有对应的色阶。`polish_paint.py` 按网格截面展开 UV 并打包贴图，检查接缝时同时看最前和最后一列。
- `polish_hair.py` 用带横截面的发束补齐侧发、后发和内层，挑光沿各束生长方向变化。`polish_tail.py` 沿尾巴的截面布置深浅交界和尖毛，保留原来的 40 个网格与十节变形骨。
- `polish_atelier.py` 重做衣领、肩褶、领结和袖口。松紧带收束袖褶，扣饰、书封和靴面分别使用独立轮廓。新鞋带和扣眼直接在两种站姿各自的鞋面截面上取点。
- `polish_dress.py` 重建折边与裙面分层，沿裙片放置银链、刺绣和挂件。`polish_ink.py` 用 Blender 合成器在透明轮廓外勾线，线宽按建档时的渲染倍率设置。使用最终渲染查看完整描边。
- 全身对照以透明区域内的耳尖和鞋底为准，保持各自宽高比。局部图按相同部位分别裁切。离线转台在同一角度切换原版和精修版。两组 144 张图均在页面内，播放时共用一个时钟。

### 复拍精修版本

需已有 `full/GLM-Embrace.blend`、`full/GLM-Full.blend`、`full/embrace.png` 和原版 144 帧转台。沿用上面的 PowerShell 7 变量。

```powershell
$polish = "$out/polish"
& $blender -b "$full/GLM-Embrace.blend" --python-exit-code 1 --python "$src/polish.py" -- --save --size 180 --samples 20
& $blender -b "$full/GLM-Full.blend" --python-exit-code 1 --python "$src/polish.py" -- --save --samples 12
foreach ($name in "GLM-Embrace","GLM-Full") {
    & $blender -b "$polish/$name.blend" --python-exit-code 1 --python "$src/check-full.py"
}
& $blender -b "$polish/GLM-Embrace.blend" -o '//portrait/###' -f 1
& $blender -b "$polish/GLM-Full.blend" -o '//orbit/###' -s 1 -e 144 -a
node "$src/full-media.mjs" --polish
node "$src/full-boards.mjs" --polish
```

`check-full.py` 会检查 26 张内嵌贴图的引用、两只眼睛和尾巴的 UV、外轮廓节点、四个鞋底接地点、尾巴变形复位及转台闭合。原版复拍无需传入 `--polish`。
