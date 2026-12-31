# Studio 3.0 记录与测量接口

在项目根目录使用 PowerShell 7 和 Node.js 26.13。命令仅读取指定的记录和文件。带 `--out` 时自动建父目录，只允许新文件。省略它可把 JSON 打印出来。下面的文件名是制作时的示例，实际试制前不会有实测记录。

```powershell
. ./authoring/Use-ProjectStorage.ps1
npm.cmd run studio:check
npm.cmd run studio -- catalog
npm.cmd run studio -- plan chatgpt --out authoring/visualizations/chatgpt/pilot/record.json

# 填写记录和实测材料后再审计
$work = "authoring/visualizations/chatgpt"
$reports = "output/studio/chatgpt"
npm.cmd run studio -- audit "$work/pilot/record.json" --stage pilot --out "$reports/pilot-01.json"
npm.cmd run studio -- audit "$work/series/record.json" --stage series --baseline "$reports/pilot-01.json" --out "$reports/series-02.json"
npm.cmd run studio -- audit "$work/ship/record.json" --stage release --baseline "$reports/pilot-01.json" --out "$reports/ship-03.json"
npm.cmd run studio -- portfolio "$reports/ship-03.json" output/studio/qwen/ship-01.json
```

- 退出码 **0** 表示命令完成，审计时为 `pass`。**1** 表示输入无效、文件读取失败或 `fail`。**2** 表示 `incomplete` 缺测或 `review` 有待复核。读 `errors`、`missing`、`warnings` 三组具体原因。失败和缺测并存时先报失败。试制空表应返回 2。自测和研究复现返回 0 只表示对应程序完成。
- 记录中的文件以该记录所在目录为基准。命令行的路径相对当前目录。用新目录固定每次导出，保存原始记录、对照画面、文件和报告。报告带文件摘要和配置摘要，不能靠它恢复原件。作为长期基线时将整套材料随母版归档，保留制作版本号。不要只保留在可清理的 `output/`。
- `series` 和 `release` 都要对照尚未包含留出动作的同角色已通过版本。单独核算下一个动作时用最近一次通过的版本作为起点，把新增动作列为新的 `holdoutAction`。换绑、改材质、更新共用程序与新增动作尽量分开构建。累计删改或一次新增多段只得到总差额。
- [策略文件](../../scripts/waifu/studio/policy.json) 的阶段项目依次累加。30 FPS 为统一展示标准。模板暂用 60 秒动作窗口和 16 分钟持续窗口。它们便于建立首轮对照，不能代表小时级稳定性。按目标设备、任务和长跑风险在采样前设置 `windowMs` 并保存依据。帧率偏差超过 0.1、P99 达到 50 ms、超过 100 ms 的间隔等触发复核。基线应保留异常，调整实现或有依据地校准策略后重新测量。

## 一份记录对应一次构建

从 `plan` 模板出发。保留 `schema: 1`，填写稳定的 `role`、唯一的构建号 `revision`、`displayHz`。模板的部件和动作可重写。项目外的新角色也可按同样结构直接提供记录。只列本轮已经实际参与表演的通道与动作，未完成项留在原角色档案中。

| 字段 | 内容与用途 |
| --- | --- |
| `probe` | 意图 `intent`、试演 `action`、接触或决策点 `marker`、需核对的 `condition`、唯一改变的因素 `change`、有序的两种 `outcomes`、`interrupt` 与未参与拟合的动作设想 `holdout` |
| `parts[]` | 稳定 `id`、描述控制关系的 `control`、`driver` 取 rigid / rig / guide / target / surface / shape / shader / local / baked / custom。后三种要补 `reason`、`scope` 和指向禁用对照的 `comparison` 文件。注明作用区域、退场、字节及遮挡收益 |
| `actions` | 按动作 ID 建表，每项含正整数 `durationMs`、引用部件的 `channels` 和按时间排列的 `markers`。每个标记含动作内唯一的 `id` 与整数 `atMs`，同毫秒按表内顺序执行。纯姿态可以没有标记 |
| `frozenControls` | 固定母版摘要、静息几何、挂点、拓扑、绑定和程序参数的可复建清单文件。去掉易变的导出时间，保留影响解算的版本。扩库时核对文件内容是否变化。把控制参数和动作曲线分开 |
| `runs` | 下文每个实测窗口的 JSON 文件路径。不同设备、主题、场景分开，不能重复计入同一文件 |
| `reviews` | 各阶段每项填写 `{ "file": "review/contact.md", "note": "实测结果及核对位置", "decision": "pass" }`。可用 fail 或 pending。证据包括原尺寸与放大对照、接触前后、恢复、未见动作、旧角色、记忆策略和回退等。工具验证文件与结论，画面质量由实际评审判断 |
| `hours` | 数值 `authoring` 与 `rework` 分别记录本角色累计首做与返工小时，互不重叠。比较时检查差额、改动范围和可靠复用比例 |
| `holdoutAction` | 扩库时已经完成的独立动作 ID。与基线比至少新增该动作，不能删掉旧动作。所有新增动作都有 motion 实测，同时重跑一条基线动作 |
| `limits` | 直接填数值上限，按字节、毫秒、小时等原单位。扩库开始至少给出 `payloadBytes` 或 `addedPayloadBytes` 之一，以及 CPU、GPU、上传、跟踪分配、堆或进程内存之一。限额根据试制和已接受的设备目标确定。没有实测的数据不能拿零占位 |

### 文件与字节

`files` 各组均为文件或目录路径数组。目录递归统计，使用原始路径，避免链接。相同文件不能申报两次。单独分发的同内容副本仍各自计费，在 `artifacts.identicalPayloads` 列出可检查的路径。工具按文件内容实测逻辑字节，不测文件系统簇占用或压缩容器内部重复程度。

- 单角色选 `pack` 成品包，或分开的 `appearance`、`motion`、`correction`。不要把二者同时相加。整体压缩时可附导出清单与单独去掉某部件的构建，逐组压缩值不能等同于实际包差。
- `shared` 统计实际分发的共用文件。全在各角色包里才填 `sharedIncluded: true` 并留空 shared。`roleBytes` 是角色自身大小，`payloadBytes` 加入共用文件。`addedPayloadBytes` 是两次 payload 的净差。
- `installer`、`installed`、`patch` 分别取完整安装文件、独立安装目录和由实际旧版本生成的升级包。交付时三项都要提供，分别报告。安装增量看 `comparison.delta.installed`，补丁大小看 `values.patch`。试制阶段已能打包时也应登记。
- `portfolio` 接收每角色一份通过的报告。共用文件按相对路径和摘要去重。相同路径不同版本会报错。各角色应使用一致的分发目录结构。不同路径即使内容相同仍计费。总数只含角色与共享资源。

## 采集窗口

[采集与呈现接口](../../scripts/waifu/studio/presentation.mjs) 可独立导入测试宿主。每个窗口从自己的起点计单调毫秒，切场景就结束上一窗口。一个 JSON 对应一次 `capture(meta).finish(metrics)` 的结果。只在测试构建启用，避免长期逐帧写日志。下面为接入示意，其中的 `host`、`body`、`meta` 和 `record` 由实际工程提供。

```js
import { capture, createPresentation } from "./presentation.mjs"
import { instrumentWebGL } from "./webgl.mjs"

const meter = capture(meta)
const probe = instrumentWebGL(host.freshWebGL2Context())
const renderer = host.createRenderer(probe.gl)
const action = record.probe.action
const take = "try-01"
const player = createPresentation({
  ...record.actions[action],
  advance: dt => body.advance(dt),
  contact(marker, atMs) {
    const outcome = body.resolveContact(marker, atMs)
    meter.event({kind: "contact", take, action, marker, atMs, outcome, confirmed: true})
  },
  complete() { meter.event({kind: "finish"}) }
})

function present(ticket) {
  const state = player.commit(ticket, atMs => {
    probe.begin()
    const submitted = renderer.submit(atMs)
    const counters = probe.end()
    if (submitted !== true) return false
    meter.submitted(counters)
    return true
  })
  if (["stale", "declined", "repeat"].includes(state)) {
    meter.event({kind: state, advanced: false})
  }
}
// 宿主到达合法相位后请求。异步返回时带上原 ticket，暂停和布局变化时让旧请求失效。
present(player.request(0))
```

- `meta` 含 `role`、`revision`、`scenario`、`source`、设备配置标识 `device`、桌面 CSS 视口 `viewport: [宽, 高]`、`dpr`、`theme`、整数 `seed` 与实测动作 ID 数组 `actions`。用非敏感标识记录设备、渲染后端、画质与供电状态。实播填 player，模拟填 simulation，后者无法通过交付审计。
- `motion` 另填 `workload`，标识固定的初态、时长、输入、动作顺序和节奏，建议用回放定义的摘要。扩库重放同一条输入并另外录制新表演。比较时核对设备、视口、DPR、主题、种子、初态、工作量和动作列表。一一配对的差值见 `comparison.runtime`。多次实验按顺序配对。
- `interaction` 另填 `initial`，标识身体、目标、开场相位和前情。固定环境与初态，分别录两次。在约定动作时刻登记 `meter.event({kind:"condition", take, atMs, variant:"control"})` 和对应的 `"changed"`，后者只改变 `probe.change`。两条记录使用相同的条件时刻和各自的表演编号。接触时分别产生 `outcomes` 中第一、第二个真实结果。控制分支也记录核对条件的时刻。不能从已知结果倒推输入。
- 两条交互还要覆盖接管。在输入、原动作被打断、后续恢复成功提交处依次登记 `input`、`cut`、`recover`。用另一次起手试打断也可以。分别调用 `player.cut()` 和新的恢复流程。计量器只记录，不能替代执行。未发生的接触不能补写。无论采用何种动画系统，都要对照原始回放确认接触几何和记忆。
- 每次真正成功提交调用 `submitted`，即使是重绘也记入成本。拒绘、过期请求、重复画面的行为时间不推进，事件分别记为 declined / stale / repeat 并记录实际 `advanced`。可用只读姿态预测准备画面，实际提交后再按事件顺序结算。若一次跨越多次接触，预测与结算用同一组带时刻的输入，不能先改变世界状态再反推过程。
- `request(atMs)` 以源动作的绝对相位取整数毫秒，从零或指定起点开始。每个表演实例拥有独立请求序列，后请求覆盖未提交的旧请求。`commit` 仅在绘制回调返回布尔 true 后结算。宿主负责资源释放、采样与调度。隐藏时 `pause()`，恢复用 `pause(false)`，换尺寸时 `invalidate()`。跨实例恢复保存 `checkpoint()` 和身体状态，重建时传 `bookmark`，首帧按书签时间提交。只传非零 `startMs` 视为该时刻及之前事件均已处理，同毫秒多事件中断应使用书签。倒拖预览独立求值。
- `finish(metrics)` 产生 `elapsedMs`、`frames`、`samples`、`events` 和 `metrics` 等。手动接入既有播放器时也可输出相同结构。`frames` 是严格递增的提交时间数组。`events[].t` 是当前窗口相对毫秒，`atMs` 是动作内毫秒，不能混用。contact、recover、finish 的 `frame` 从 0 起，必须是当时最新提交。每个 take 中同一个 marker 只能确认一次，落空也应确认真实结果。

### 实测和缺测

| 阶段新增场景 | 应采集的实际内容 |
| --- | --- |
| pilot | motion 每条至少有 `cpuMs`、`uploadBytes`、`trackedGpuBytes`。interaction 需要同一起点两种真实结局和接管恢复 |
| series | motion 增加 `heapBytes`。idle 和 hidden 提供 `uploadBytes` 与 `drawCalls`。真正静止可无帧。隐藏不能继续绘制、上传或结算。resume 记录同名事件并有后续提交 |
| release | motion 增加 `gpuMs`、`processBytes`、`powerW`。off 须无提交，绘制与上传为零，提供同设备同窗口功耗。switch 记同名事件、切换后新帧与旧角色的 `unreleasedBytes`。sustained 提供跟踪分配、堆与进程内存，另外保存随时间变化的原始数据 |

每帧向 `submitted` 传相同的字段，或在窗口结束后通过 `metrics` 传入经外部量测的汇总。一个字段只能选一种方式。CPU、GPU 使用每帧 P95 毫秒，其余逐帧 counters 取窗口最大值。单次资源分配、加载和未成功提交的工作另存总量，不能丢弃。总预算取各角色开启窗口的最大值。功耗附 `powerWindowMs`，正反序配对测量。GPU 时间用有效的异步计时或设备追踪，进程、堆和功耗使用外部计量。检查器不把 JS 提交耗时当 GPU 耗时。缺测留空并标出，不得编造清零。

`fps` 按首末成功提交间隔计算，`windowFps` 按全窗计算。同步查看首尾等待、P50 / P95 / P99、最大间隔、超过 67 / 100 ms 的次数和 `missedRequests`。对照源相位与可见记录逐段检查卡顿和重复帧。成功提交无法保证显示器已完成显示。空闲和隐藏单独测量。人工复核应包含低性能设备与全负载窗口，多次开关后回到基线的趋势。

## WebGL 与历史实验

[WebGL 计量器](../../scripts/waifu/studio/webgl.mjs) 需要从新建的独立 WebGL2 上下文开始，所有调用通过返回的 gl。它统计标准缓冲区分配、实际提供的字节和核心绘制调用。`begin/end` 包住同步工作，`totals()` 是累计提交字节、累计绘制次数和当前跟踪缓冲分配。无帧窗口可取两个快照差。数字容量分配只计跟踪分配。另核对纹理、着色器、扩展调用、浏览器自身开销和队列。WebGL 错误或上下文丢失时当前计量作废，重新建立一轮。有探针和无探针的成本另行对照。

[离线属性分析](../../scripts/waifu/studio/streams.mjs) 在 Node 中用 `inspectStreams(40, {position:12, normal:12, material:16})` 逐个描述字节布局，按同一拓扑调用 `sample(vertices, indices)`，最后取 `result()`。为每个布局与连通关系单独建实例。仅当某属性在全部样本中逐字节相同，才给出拆分建议。估算假定索引只传一次，每帧原本提交完整顶点。不能外推至新动作、服装或光照。

本机可选复验依赖原始实验目录。仅向 `--life` 传入可信的本地工程，因为会直接加载它的源模块。工具自测和角色审计都不依赖这些文件。

```powershell
. ./authoring/Use-ProjectStorage.ps1
npm.cmd run studio -- research --life ../waifu-life-lab-20261227 --motion output/motion30
node.exe scripts/waifu/studio/kit-check.mjs
```

第一条研究命令复算 Gemini 历史包、提交记录、六类几何和行为分支。第二条启用仅回环可访问的临时只读服务，用 Codex 内置浏览器打开输出地址。服务仅提供固定试件与脚本，十分钟后停止，亦可按 Ctrl+C 提前停止。

[首次 WebGL 复验记录](kit-readback.json) 来自本机内置浏览器。保留会变色的折扇，其他五件单独上传静态材质，每帧检查假设。六件分别跑 240 个姿态。两边各绘制 1,440 次，逐帧比对 192 × 192 的 RGBA，共 53,084,160 个像素位置，差异为 0。缓冲数据提交从 531,274,368 B 降至 361,771,744 B，减少 31.90%。报告中的 `visible` 统计非零像素，`trackedGpuBytes` 取释放后值。采集使用同步读回，不能用于证明帧率、驱动总线流量、GPU 时间或功耗改善。试件与替代布局都没有写入正式渲染器。
