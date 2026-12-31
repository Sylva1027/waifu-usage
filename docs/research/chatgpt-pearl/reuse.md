# 工程复用索引 · 下一位角色能拿走什么

[返回案例索引](README.md) · [模型](model.md) · [动作](motion.md)

## 已有公共工具

以下入口本来就在项目中，无需搬运白龙目录。核对时，白龙 acts5 下的 `presentation.mjs` 和 `webgl.mjs` 分别与项目公共版本逐字节相同。两者都可独立引用，但播放器自己的事件语义仍归角色控制器负责。

| 想解决的问题 | 公共入口 | 使用时最重要的区别 |
|---|---|---|
| 请求过期、跳过事件、重画重复记账 | [presentation.mjs](../../../scripts/waifu/studio/presentation.mjs) 的 `createPresentation`、`capture` | 记录用毫秒，白龙动作取样用秒。准备与成功绘制分开处理。白龙已有自己的播放器，不能让两层都结算同一事件 |
| 单帧成本与释放 | [webgl.mjs](../../../scripts/waifu/studio/webgl.mjs) 的 `instrumentWebGL` | 实际绘制使用返回的 gl，按 begin/end 取差量，销毁后看 totals。只计缓冲区提交与分配、绘制调用和 JS 耗时。纹理、总线流量和 GPU 时间需另测 |
| 顶点回读太大，复验反复写盘 | [proof-store.mjs](../../../scripts/waifu/studio/proof-store.mjs) · [采集与存储](../../waifu-studio/storage.md) | `createProofCapture` 采集、`readProofChunk` 按需回读。测量证据保留在制作端，不进入角色包 |
| 多个角色共用资源怎么计费 | [cost.mjs](../../../scripts/waifu/studio/cost.mjs) 的 `inventory`、`compareBuilds`、`portfolio` | 先按真实构建和内容核对新增项，分开报单角色、共用项、安装包及补丁。离线 HTML 与服务资源是不同交付形态 |

## 能移植的方法和必须重取的输入

| 白龙实现 | 能沿用的思路 | 换角色先替换什么 |
|---|---|---|
| [手臂](../../../authoring/visualizations/chatgpt-pearl/acts5/hands.mjs) · [掌型](../../../authoring/visualizations/chatgpt-pearl/acts5/palms.mjs) | 两段定长、腕部目标、肘部优先方向、近伸直时缓和变化。掌心、握合、指尖倾转分开 | 肩肘腕静止中心、骨长、局部轴、左右符号和肘弯平面。当前上下臂长度来自 14.1，不能直接套到另一身体 |
| [发束](../../../authoring/visualizations/chatgpt-pearl/opal/locks.py) · [尾部](../../../authoring/visualizations/chatgpt-pearl/opal/tail.py) · [翼膜](../../../authoring/visualizations/chatgpt-pearl/opal/wings.py) | 引导线、渐变截面、固定根部、自由端滞后。检查曲线长度和局部面片拉伸 | 根部附着、弧长、截面和动作范围。12 版翼膜曾有面片面积达到静止的 2.49 倍，若换密纹布料要先看纹样失真 |
| [衣片](../../../authoring/visualizations/chatgpt-pearl/opal/dress.py) · [坐姿局部修正](../../../authoring/visualizations/chatgpt-pearl/acts5/seat-trim.mjs) | 衣料随承重点变化，局部修正由现有姿势驱动，退场回到原形 | 衣缝、材质分区、固定点、左右腿和手腕位置。代码里筛选白龙流苏的坐标范围只对当前网格有效 |
| [动作分派](../../../authoring/visualizations/chatgpt-pearl/acts5/director.mjs) · [播放器](../../../authoring/visualizations/chatgpt-pearl/acts5/player.mjs) · [拖动](../../../authoring/visualizations/chatgpt-pearl/acts5/drag.mjs) | 按时间与上下文取姿势。按最后成功显示的状态接管，倒拖只作观察。动作可共用连续的前半段 | 动作清单、分叉语义、目标、支撑和持有者。现有 CP 才有该组接触标记。S06 的 wait 表示臂弯，U08 的 wait 代表另一侧，不能作为通用分支词典 |
| [编译](../../../authoring/visualizations/chatgpt-pearl/acts5/compile.mjs) · [绘制](../../../authoring/visualizations/chatgpt-pearl/acts5/view.mjs) · [特效](../../../authoring/visualizations/chatgpt-pearl/acts5/special.mjs) | 静态网格常驻，构建时组装着色器。只提交变化的控制区间。临时特效按需绘制并读取已有深度 | 顶点属性、控制槽位、材质标识、遮挡顺序。白龙的 104 个 float，以及 F07 和 S06 用相反符号复用一个分量，都依赖现有动作组合。若新动作同时需要两个效果，应拆开 |
| [模型编码](../../../authoring/visualizations/chatgpt-pearl/acts5/mesh.mjs) · [差分重排](../../../authoring/visualizations/chatgpt-pearl/acts5/wire.mjs) | 按属性和索引的相关性重新排列，压缩前后分别以普通和 GPU 模式解码，比对属性、索引和绘制顺序 | 数据布局与索引宽度。当前 packModel 只接收 WDP2、16 位索引输入。无损只指保持输入量化模型，不能推断与高精母版逐点相同 |
| [接触检查](../../../authoring/visualizations/chatgpt-pearl/acts5/proof/fit.mjs) · [回读与例外](../../../authoring/visualizations/chatgpt-pearl/acts5/proof/README.md) | 按动作区间、受检部件和左右侧定位，保留对照组。服装看穿出与悬空，接触看距离和朝向 | 休止网格、索引、分组与合法搭接对。R05 藏到框后允许鞋低于框沿，不能推广为所有动作免测。原有翼根、腿裙等搭接仍可能相交 |

## 生产实验里最有用的三条证据

**一、真正留出一段未参与调整的表演。** 早期“急转收翼”已用于调整后发，留出改用冻结后的 5 秒挥手。首次做完即保存结果，修订后再测，分开记录第一次能做到什么和修好要花多少。新增挥手时网格增量为 0，行为模块增加 877 B，操作页面与脚本增加 343 B，清单增加 13 B，试制分发净增 **1,233 B**。[完整双组对照](../../../authoring/visualizations/chatgpt-pearl/series/README.md)与[单段曲线试验](../../../authoring/visualizations/chatgpt-pearl/holdout/revised/README.md)统计范围不同，后者的 809 B 不能代替整包增量。此案例证明同一身体能扩一段动作，没有证明换一位角色的工时。

**二、选版时把变更范围也冻结。** 第五轮从比较稿选定 D03、A03 的 B，并重绘 H05。定稿与比较稿的模型字节相同，整包净增 **975 B**，包含三项改动。H05 维持 10.8 秒时值、表情、掌间手势和原时钟，电球在 5.27 至 10.08 秒出现，松手提前退场。对照[原版与定稿录像](../../../output/chatgpt-pearl/acts5/mobile/chosen/H05-comparison.mp4)看手指是否挡住球体，另看 R02 共用绘制通道。网格回读看不到半透明放电。

并行修订时，适合先约定同一模型版本、坐标系、动作时间与控制分量的含义。手部、身体、道具分别做完，还要在同一入口复播。保存候选时把“哪个部位选了哪个版本”写明。第五轮的 [selection.mjs](../../../authoring/visualizations/chatgpt-pearl/acts5/proof/selection.mjs) 同查独立播放器、直接采样和 DAY 内的 D03，避免选项选对了、组合还在演旧稿。

**三、同时看包、上传、常驻和表演。** 定稿白龙分发 276,171 B，其中模型 231,723 B，动作和播放器合并 43,671 B，清单 777 B。定稿回放上传峰值 308 B。独立预览记录的 GPU 缓冲为 1,196,494 B。同机对比加上 192 × 256 的颜色与深度目标后为 1,589,710 B。数值差来自计量范围。

[跨角色实测](../../../output/role-compare-20261230/README.md)中，Gemini 的分发包小于 GLM，但每帧上传更多。局部更新实验在连续片段节省 52.30%，频繁切换抽查节省 35.23%。GLM 在小尺寸裁减常驻纹理节省约 36.86 MB。两者都只在隔离副本验证，未改原包。这些结果支持先找占用大头，无法推导固定预算或省电比例。

## 给后五位保留的问题

下面沿用[项目候选方向](../../../scripts/waifu/studio/roles.json)，用来说明如何验证迁移。角色造型、动作与制作顺序仍待各自设计。

| 候选 | 试用白龙的哪条经验 | 哪一帧最能暴露问题 |
|---|---|---|
| Qwen | 从扒框与转腕借用掌面检查，从发梢借用相位检查 | 折扇半开时改变落点。看拇指是否仍抵扇轴，流苏有没有挂入袖口 |
| DeepSeek | 从后发、翼膜和短尾借用边缘、截面、弧长量法 | 攀边失败回水时，看尾鳍能否变向又保持根部连接，水线遮挡是否跳变 |
| Kimi | 从托云借用双手目标，从掩嘴借用可见性检查 | 转身举笛的中途，看唇、笛口、按孔手能否同时成立。白龙的简化握合控制可能不够 |
| Claude | 从分支交接借用持有者与接管时机 | 放书途中折返。书角已落桌时，手和桌面如何交接支撑，书签是否穿页 |
| Grok | 从两步转身借用脚掌支点，从坐姿借用衣摆跟随 | 踢出后棋盘重置时，旧目标应失效，支撑脚仍需承重。看回收路径与腰带 |

如果两位角色的输入和失败方式都相似，再考虑把算法抽到项目公共层。只在白龙上有效的修正留在原工程。要判断某条经验值不值得进入技能，可保持 4.0 为对照，在全新场景中只改变一条提示，匿名比较成片和返工量。现阶段没有新增技能条目。

## 本机怎么复核

从仓库根目录用 PowerShell 7 执行。前两条 Node 命令为角色测试和定稿选版复验，需要本机保留的白龙工程、比较稿与定稿。最后一项读取前一轮的采样文件，重算摘要，不会重新实播。

```pwsh
. ./authoring/Use-ProjectStorage.ps1
$p = 'authoring/visualizations/chatgpt-pearl/acts5'
node --test "$p/*.test.mjs" "$p/flight/*.test.mjs" "$p/hands/*.test.mjs" "$p/proof/*.test.mjs"
node "$p/proof/selection.mjs" cc0cef4fd2af0a38
Push-Location ./output/role-compare-20261230
try { node verify.mjs } finally { Pop-Location }
```

本次整理重跑了 120 项角色测试和选版脚本。D03、A03、H05 分别比对 112、109、325 个样点。文中造型、几何、体积和性能数字来自对应历史版本的记录。未重新渲染全库，未重新进行技能盲测。
