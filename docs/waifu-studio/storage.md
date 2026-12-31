# 角色制作中的无损顶点采集

在工程根目录使用 PowerShell 7 和 Node.js 26，先运行 `. ./authoring/Use-ProjectStorage.ps1`。本机数据落在 E 盘。按角色、拓扑与冻结版本分目录，保留网格、绑定、采样代码、构建标识和原始动作记录。播放仍以 30 FPS 展示，保留动作时值、分支和失败样本。

## 生产入口

动作按时间、事件和控制量创作。能够直接验证控制量的环节，保存控制量与标记即可。需要核对穿模、脚底滑移或交接时，再保存 GPU 实际回读的顶点。不要为了制作缓存而把全部动作预烘焙成稠密顶点帧。

本地制作工具直接使用 [proof-store.mjs](../../scripts/waifu/studio/proof-store.mjs)。输入为按帧、顶点、xyz 排列的小端 Float32 原始字节。生产者独占版本目录的写入，逐块等待确认。每块 1 至 8 帧，最多 8 MiB。顶点数较大时按大小缩短块长。整份清单上限 8 MiB，长动作库按完整动作分成多个标签。

```js
import { mkdir } from "node:fs/promises";
import { createProofCapture, verifyTag } from "./scripts/waifu/studio/proof-store.mjs";

export async function recordTake(folder, metadata, batches) {
  await mkdir(folder, { recursive: true });
  // metadata 传入 tag、verts、mesh、shader、revision、displayHz 等真实采样信息。
  const capture = createProofCapture(folder, metadata);
  for await (const { xyzBytes, rows } of batches) {
    await capture.append(xyzBytes, rows);
  }
  await capture.finish();
  return verifyTag(folder, metadata.tag);
}
```

一次上传必须使用新标签。标签使用小写英文字母、数字和连字符，通用接口最多 56 字符，Pearl 最多 36 字符。每行保留原时间、控制量、所有者和分支。捕获时不要改写传给写入器的缓冲区。单帧超过上限、非 xyz、非 Float32、顶点顺序变化或其他格式需要独立适配并做真机试验。不要静默转换精度。

已有分块发送器可用 `proofReceiver(folder, verts)`。Pearl 三版的预览服务已接入这个入口，按原顺序接收二进制请求和最后的 JSON，普通动作流报告仍为 JSON。服务器进程正常重启才会加载新的服务端逻辑。已打开的旧进程仍能写旧格式，新读取器兼容。严禁为更新写入方式中断正在录制的动作。

## 存放和读取

- `标签.json` 是提交完成的标记。每一块在 `.frames/块名.bin.json` 留下帧顺序和校验值，每个新对象在 `.frames/objects/` 只写一次。完全相同的帧共用对象，原控制行、帧数和停顿时长不变。整数差分、字节重排和 Zstandard 可逆，保留原始浮点位模式。
- 使用临时文件、刷新和 NTFS 硬链接无覆盖发布。写入中断后可用相同顺序和相同内容重试。冲突、未提交块、摘要不符和缺块都会阻止错误提交。意外退出可能留下临时文件或未提交的对象。检查写入进程和所有引用后再处理，不按文件年龄清除。
- 读取使用 `readProofChunk(join(folder, chunk.file), chunk.hash)`。依次识别已封存版本、制作中对象和旧格式。离线 Python 检测可用 [ProofFolder](../../scripts/waifu/studio/proof_path.py)，通过本地 Node 管道按需还原，最多暂存最近三块。用完调用 `close()`。第三方读取器用下面的导出命令。
- 一个版本作为整体保存。复制或备份时包括隐藏的 `.frames`、同目录原始清单及版本依赖。历史 Pearl 的 `.frames/archive.json` 还依赖本机 `authoring/archives/waifu-20261230/pearl/` 的对应版本包。需要独立迁移时用该目录上级的 `Manage-Storage.ps1` 导出。
- 不要把制作目录、临时解压和验证工具加入发布包。主要发行指标仍由原 Studio 策略检查。

## 复核与预算

```powershell
. ./authoring/Use-ProjectStorage.ps1
$dir = Join-Path $env:WAIFU_OUTPUT_ROOT 'chatgpt-pearl/acts3/proof'
npm.cmd run studio -- proof verify $dir cuddlem
# 导出到全新目录，恢复旧工具需要的清单和 .bin
$raw = Join-Path $env:WAIFU_OUTPUT_ROOT 'cuddlem-export'
npm.cmd run studio -- proof export $dir cuddlem --out $raw
# 将旧数据流式导入独立版本目录。原件保持不动
$edition = Join-Path $env:WAIFU_OUTPUT_ROOT 'cuddlem-import'
New-Item -ItemType Directory -Path $edition
npm.cmd run studio -- proof import $raw cuddlem --out $edition
```

`plan` 为每个角色生成 `proofStorage.captures`。将实际使用的每次顶点采集登记为一项，字段为 `directory`（相对制作记录的目录）、`tag` 和 `manifest`（由 verify 返回的原始清单 SHA-256）。不做顶点回读的任务保留空列表。老记录可继续读取。

`audit` 在 pilot、series 和 release 都逐块校验已登记的证据。清单被改动、重复登记或仍有裸块会失败。用 `limits.proofBytes` 设定有实测依据的制作预算。没有登记证据时不会把未测存储记成零。没有清单的生产工具需要先接入接口，审计不会自动发现任意外部输出。

`rawBytes` 是还原的顶点字节数。`storedBytes` 是读取单项依赖的文件长度合计。制作中的对象按引用去重，冷档按整卷及索引依赖计入。`values.proofBytes` 对本次审计的全部已登记依赖按路径去重，不能把每个标签的整卷体积相加。这个值与 NTFS 分配空间、全盘占用、发行体积、GPU 负载各有不同的用途。

完成带打断与失败分支的短动作后再看存储、质量、交互、工时与实际运行负载。合成测试、旧样本回放及压缩比例均不能作为新角色成品验收。

## 本机旧工程与重制

GLM 的 WH1、WH4 历史形变共用本机 `authoring/archives/waifu-share-20261231/`。该目录含唯一数据，随旧库一并备份。仍用原 GLM 快捷方式按场景打开。需要带走某个版本的形变，先用同目录 `Manage-Shared.ps1 -Action List` 查看库名和版本名，再用 `-Action Export -Family WH4 -Version glm-f0410-review -Destination E:\GLM-f0410-copy` 导出可单独解码的包。详细说明见本机归档目录的 README.md。

复跑 Motion30 请使用 WH2 的 `Build-Motion30.ps1`，按镜头取用原始场景及 PC2。只需要单个镜头时，用上述共享入口的 `-Action Mirror -Take air -Destination E:\Motion-air`。保留原 Gemini G 的 takes、WH2 数值包和 WH7 的 T1 输入。重制时新建版本目录，避免覆盖按摘要定位的旧依赖。
