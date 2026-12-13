# 历史保留与转移

简体中文 · [English](history-retention.en.md)

Waifu 长期保留已索引的用量。当前源码中的 Lite 独立保留服务机器本地今天及前 91 天的记录。即使来源文件消失，保留期内的用量仍可查询。跨日后最早一天退出“全部”，原始日志、Waifu 索引、已导出的包和备份不受影响。

长期保留或换电脑时，在记录到期前备份用量数据库。有外置冷历史时使用完整包。来源配置和其他本地设置另按[升级说明](15-delivery-upgrade.md)保留。

## Lite 快捷命令

使用独立库的 Lite 可省略源库路径。已配置 `agent-usage` 命令时，可在 PowerShell 7 中按需选择以下操作。直接使用解压包时，将 `agent-usage` 换成 `node src/cli.js`。使用源码时换成 `node src/cli-lite.js`。默认主目录可省略 `--home-dir` 和后面的路径。

```powershell
# 备份到新文件并校验
agent-usage history backup ./agent-backup.sqlite --home-dir $env:USERPROFILE
agent-usage history verify ./agent-backup.sqlite

# 导出到新目录并校验
agent-usage history export ./agent-bundle --home-dir $env:USERPROFILE
agent-usage history verify ./agent-bundle
```

两种操作都在临时副本上应用导出当日的 92 天范围。备份保留后续采集所需的状态，适合恢复。导出的历史包去除 Lite 私有采集状态，适合跨版浏览。以下显式指定源库的写法也可继续使用。

## 备份与普通恢复

以下命令在解压后的运行包根目录执行，Windows 使用 PowerShell 7。备份与恢复目标须为新路径。备份和导出都要先按版本选择源库。旧版 Lite 与 Waifu 共用索引时，使用 Waifu 路径。

```powershell
# Waifu
$usageDB = Join-Path $env:USERPROFILE '.codex-usage/usage-index.sqlite'
# Lite 独立库改用下一行
# $usageDB = Join-Path $env:USERPROFILE '.codex-usage/agent/active.sqlite'
node src/cli.js history backup $usageDB ./usage-backup.sqlite
node src/cli.js history verify ./usage-backup.sqlite
node src/cli.js history restore ./usage-backup.sqlite ./usage-restored.sqlite
```

备份包含已提交 WAL。保留生成的数据库、相邻 manifest 和全部附件；普通恢复只恢复用量，不覆盖已有目标，也不自动切换活动服务。

主库已登记外置冷段时，单库备份会拒绝遗漏它们，改用完整包。Waifu 备份在存在成就档案时一并保存，完整恢复需显式指定，见[成就说明](achievements.md)。

## 完整包导出与导入

```powershell
# 使用上节按版本选择的 $usageDB
node src/cli.js history export $usageDB ./usage-bundle
node src/cli.js history import ./usage-bundle ./usage-imported
```

完整包包含主库、已登记冷段、各包声明的上下文和附件。导入验证后生成独立的查询实例，保留包内完整范围。两版均可打开 Lite 导出的无价目 v3 包，导入不会把记录合并到活动库。移动时保留整个包，不能只留下主 SQLite。自定义配置位置时，导出可添加原 `--home-dir` 参数。

查看导入数据须使用导入服务工厂，以载入包的固定上下文。在包根目录运行以下命令，再打开 `http://127.0.0.1:3766/`；按 `Ctrl+C` 停止：

```powershell
node --input-type=module -e 'import { createHistoryArchiveImportServer } from "./src/server.js"; const server = await createHistoryArchiveImportServer("./usage-imported"); server.listen(3766, "127.0.0.1");'
```

两版运行包均从 `src/server.js` 导入该工厂；源码开发 Lite 时改用 `src/server-lite.js`。不要只把普通服务的数据库路径指向导入目录里的 runtime。

Waifu 导入实例使用包内固定价目与服务档位上下文，不启动价格更新或成就，也不允许修改价目。无价目的 v3 包在初始化时捕获一次可用价目，随后固定。普通冷热历史查询仍使用当前查询价目，不按各冷段分别计费。

## 历史格式兼容

- **v1**：用量包，必须包含完整价目快照。
- **v2**：带成就附件的用量包，仍必须包含价目；成就附件按自己的格式验证。
- **v3**：支持无价目。Lite 新备份／导出／封存使用此格式，价目、价目版本和核对时间明确为 null；成就字段为 null 或有效附件记录。

两版均可校验、导入和压实 v1／v2／v3。不能把缺价目的损坏 v1／v2 当作 Lite 包。Waifu 普通有价目备份沿用 v1，带成就时使用 v2。

Lite 不为活动库附带旁边的成就档案；转移旧包时仍校验并保留包中已声明的价目、服务档位和成就附件。它不激活这些档案，`--with-achievements` 完整恢复仅由 Waifu 提供。

下列历史命令在两版运行包中都使用 `src/cli.js`；源码 Lite 使用 `src/cli-lite.js`。`~/.codex-usage/`、旧索引及来源配置继续兼容，无需手工更名或删除。

## 历史文件与保留

- **主库**保存近期事实、来源身份、额度、冷段登记和修订覆盖。
- **冷包与相邻 manifest**保存封存事实、摘要及声明的上下文和附件。
- **`.history-cache/`**保存可重建的查询投影，不能替代主库或冷包。
- **`compaction.json` 和新旧包**支持压实中断恢复及回滚。

自动封存默认关闭。冷包丢失或损坏时，完整查询会报错；恢复原文件后可重试。封存明细保留当时原值，主汇总采用有效修订。Hermes 累计行修订或删除会更新当前汇总，整库不可读或消失则保留上次已索引历史。

## 手动封存

以下封存与压实操作适用于长期历史库。Lite 的独立活动库按日淘汰，长期留存请使用备份或导出。

`dry-run` 只检查并报告封存条件，默认门槛为 400,000 条事件和 180 天边界：

```powershell
node src/cli.js history archive ./history/source.sqlite --dry-run
```

<details>
<summary>创建封存候选并提交</summary>

先备份并在独立数据副本操作。通过 [history-archive.js](../src/history-archive.js) 创建明确半开区间 `[startMs, endMs)` 的候选，并验证：

```js
import { DatabaseSync } from "node:sqlite";
import { createHistoryArchiveCandidate, verifyHistoryArchiveCandidate } from "./src/history-archive.js";

const source = new DatabaseSync("./history/source.sqlite", { readOnly: true });
try {
  await createHistoryArchiveCandidate(source, "./history/cold.sqlite", {
    startMs: Date.parse("2026-01-01T00:00:00Z"),
    endMs: Date.parse("2026-02-01T00:00:00Z"),
  });
  await verifyHistoryArchiveCandidate("./history/cold.sqlite");
} finally {
  source.close();
}
```

解包后的 Lite 默认生成不含价目的 v3 候选。若在同时包含两版的源码目录执行 Lite 示例，请在选项中加入 `edition: "lite"`。Waifu 的默认价目行为保持不变。

在包根目录以 ESM 执行上述代码后提交，备份目标仍须为新目录：

```powershell
node src/cli.js history archive ./history/source.sqlite --commit ./history/cold.sqlite --backup ./history/precommit-bundle
```

提交前重新核对候选并生成、验证完整前置备份，再登记冷段并移出对应热事实。无有效时间或范围外事件留在主库。冷包及相邻 manifest 从此也是历史的一部分，需要一起保留。

</details>

## 归档压实与回滚

压实回收冷包内部空闲页，保留逻辑事实、ID、各包原有价目／无价目标记及附件。普通启动或刷新不自动压实。

先停止对应实例的写入与查询，备份完整历史，再执行；首次目标目录必须不存在：

```powershell
node src/cli.js history compact ./history/source.sqlite ./history/compacted

# 用当前主库和同一映射回滚，保留压实后新增与修订
node src/cli.js history compact ./history/source.sqlite ./history/compacted --rollback
```

显式切换需要匹配的 Windows 助手及可用文件租约，构建与校验见[开发指南](03-development.md#windows-助手)。保护不可用或验证失败时不会切换登记，旧历史继续保留。

命令生成新包与 `compaction.json`，切换引用后更新查询投影。中断且已有完整映射时，重跑同一命令可继续恢复；不完整的残留目录需保留排查，重新开始使用新目录。

压实会额外保存新包，不自动删除旧包。确认正常、回滚窗口结束，且没有其他主库、完整包或冻结快照引用旧路径后，再回收旧包。压实回滚使用当前主库与原映射，不用旧主库覆盖当前主库。

## 开发接口

<details>
<summary>历史查询与导入 HTTP 接口</summary>

- `GET /api/history/archives`：冷段目录与可用状态。
- `GET /api/history/archives/<segmentId>/days`：原封存日线。
- `GET /api/history/archives/<segmentId>/events?startMs=<ms>&endMs=<ms>&limit=100&afterId=0`：按原始 ID 分页读取明细；`limit` 为 1–500，使用返回的 `nextAfterId` 继续。
- GET 可追加 `snapshot=<id>` 使用已有冻结快照，过期返回 410。
- `POST /api/history/imports`：JSON 提供 `sourceDirectory` 与新的 `importDirectory`；成功 201，目标存在 409，不切换当前服务。

导入实例不提供 full detail（400），不允许修改价目（405）。历史管理通过 CLI 进行，主页不另设归档维护面板。

</details>
