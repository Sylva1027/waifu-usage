# Lite 独立构建、验收与性能基准

## 独立源码与候选包

Windows 示例在仓库根目录用 PowerShell 7 运行。需要 Node 26.13 或同系更新版本、Windows Rust 工具链及系统 tar。浏览器验收使用独立提供的 Playwright 和 Edge，环境变量见下节。

`node scripts/lite/export-source.mjs` 只用 Node 内置模块。它在系统临时目录创建一个仓库外的新目录，输出其路径，供后续复核。导出包括 Lite 及共享源码、测试、原生助手源码和独立工具链，不复制仓库根包、node_modules、已构建的助手、皮肤或 Waifu 实现。目录需保留至验收完成。

~~~powershell
$source = node scripts/lite/export-source.mjs
if ($LASTEXITCODE) { throw "导出失败" }
Push-Location -LiteralPath $source
try {
    npm.cmd ci --ignore-scripts --no-audit --no-fund
    if ($LASTEXITCODE) { throw "依赖安装失败" }
    foreach ($step in 'native:build', 'native:check', 'test:lite', 'package:lite') {
        npm.cmd run $step
        if ($LASTEXITCODE) { throw "$step 失败" }
    }
    npm.cmd run package:lite:check -- --browser
    if ($LASTEXITCODE) { throw "解包验收失败" }
} finally {
    Pop-Location
}
~~~

开发安装仅锁定 TypeScript。版本来自 [lite/package.json](../../lite/package.json)，在导出前调整该文件的 `version` 和 `releaseVersion`。导出时根包从 [独立工具清单](../../lite/toolchain/package.json) 和产品版本生成，源码用 `src/cli-lite.js`。ZIP 直接携带产品清单，五个命令 `agent-usage`、`waifu-usage`、`waifu-agent-usage`、`codex-usage`、`cud` 均指向包内 `src/cli.js`。解包使用 `node src/cli.js --help`，无需 npm 安装。清单声明的别名不会自动写入系统 PATH。

## 在完整仓库选择产品

已安装开发依赖、原生助手与源码匹配时，可直接选择一行命令。若缺少助手，先在 Windows 运行 `npm.cmd run native:build` 和 `npm.cmd run native:check`。

| 范围 | 构建 | 解包及浏览器验收 | 默认位置 |
|---|---|---|---|
| Lite | `npm.cmd run package:lite` | `npm.cmd run package:lite:check -- --browser` | `output/releases-lite` |
| Waifu | `npm.cmd run package:waifu` | `npm.cmd run package:waifu:check -- --browser` | `output/releases-waifu` |
| 双包 | `npm.cmd run package:release` | `npm.cmd run package:check -- --browser` | `output/releases` |

构建只接受 `output/` 下的新目录。重跑时可给同一行的两条命令各传相同路径，如 `npm.cmd run package:lite -- output/lite-run-02` 和 `npm.cmd run package:lite:check -- output/lite-run-02 --browser`。省略 `--browser` 仍验证文件、原生助手、CLI、HTTP 与备份恢复。构建不会发布或覆盖现有候选。

- `release-manifest.json` 的 `variants.<edition>` 记录该版本的名称、版本号、bin、ZIP 名与摘要、逐文件摘要、schema、备份格式和助手回执信息。双包顶层版本沿用 Waifu，单包用所选产品版本。只有双包比较同路径共享文件的字节，排除产品清单及三个产品入口。校验命令与构建脚本使用同代清单。
- 解包验收在仓库外进行，输出 `acceptance-http.json` 或 `acceptance-browser.json`。先比较两版冷索引的通用统计，再独立验证 Lite 手动刷新。已发布索引只列出有记录的来源，冷发现还会列出空目录。每次运行使用新的临时路径，跨次比较时需注意路径参与来源身份计算。
- 独立包默认创建无价目的 v3 历史候选。在混合源码中直接调用历史 API 做 Lite 测试时传 `edition: "lite"`，旧包中已声明的价格和档位仍需验证并保留。

## 测试命令

以下命令使用临时数据和本地测试服务。跨版测试在完整仓库运行。

~~~powershell
npm.cmd run test:lite
npm.cmd run test:lite:interop
npm.cmd run --silent bench:lite -- --size=medium --starts=5 --samples=20 --idle-ms=30000 --browser
~~~

## 独立候选与长稳测试

在完整仓库的 GitHub Actions 中选择 `CI` 和 `edition=lite` 可以验证独立源码及单包。共享代码变更会检查两个版本。`Release candidate` 的默认值 `both` 保持双包流程，选择 `lite` 只生成 Lite 候选。额外的跨版互读测试使用完整仓库，与独立源码、运行时和依赖目录分开执行。候选工作流不会发布版本。

下载 Lite 候选并解压到例如 `output/candidate`。其中 `lite/` 包含原始 ZIP、`release-manifest.json` 和 Windows 的 `acceptance-browser.json`。Ubuntu 与 macOS 回执分别放在 `ubuntu-24.04/` 和 `macos-15/`。运行[回执检查器](check-candidate.mjs)核实三份记录确实来自三个平台，ZIP 摘要、版本、原生助手、双语浏览器、数据量与备份恢复均匹配。跨运行的临时来源路径不同，不能直接比较含来源身份的整份回执摘要。

~~~powershell
node scripts/lite/check-candidate.mjs output/candidate
~~~

[稳定性脚本](stability.mjs)在 Windows 上使用已执行浏览器验收的本地单包。输入为上述候选根目录，输出须为全新的目录。混合测试还需将同一批验收的 Waifu 单包、清单和 Windows 回执放在 `waifu/`。可先在另一个输出目录使用 `--smoke` 做四轮自检。去掉该选项运行正式时长。

~~~powershell
node scripts/lite/stability.mjs --candidate=output/candidate --lane=standalone --output=output/long-lite
node scripts/lite/stability.mjs --candidate=output/candidate --lane=mixed --output=output/long-mixed
~~~

- 独立组连续两小时使用一个 Lite 服务。混合组在同一测试库中先运行 Waifu 和 Lite 各 40 分钟，再用 40 分钟每 30 轮交替启动两版。前两个阶段每 120 轮重开一次。两组的数据库、日志和快照目录相互独立。
- 脚本核对 ZIP 与逐文件摘要，在临时目录解包。每轮写入一条合成记录，定期修改旧记录、复查冻结值、并发读取、取消已到达服务的请求并重新读取。按时间戳核对今日、本周、本月、自选、5 小时和 7 日用量。关库后检查临时快照、子进程、文件改名、只读重开、完整性和外键。
- 查看输出目录的 `trace.jsonl` 和 `receipt.json`。只有 `passed=true` 且 `smoke=false` 才代表完整时长跑完。单独检查每个阶段的内存、快照与 WAL 趋势。RSS 与 CPU 采样包括当前服务和测试驱动，执行器另计存活数量。失败时保留临时路径和错误，复跑应使用新输出目录。
- 回滚在隔离副本演练。先停稳服务和执行器，记录程序与配置，保存完整用户目录、外置数据库及 WAL/SHM、冷段和相邻清单。先在新目录验证恢复，再让上一兼容版本读取含新增和修订的当前数据。核对冷热总量、明细、会话数、配置和成就。旧版无法识别当前 schema 时只搭配升级前一致副本验证，保留升级后整套数据。压实逆切用原 compaction.json 复核压实后新增事实。

## 运行边界

- `src/cli-lite.js` 选择帮助、旧命令别名、内存与历史策略。`src/cli-core.js` 负责进程和登记，`src/cli-history.js` 仅在执行历史命令时载入。
- `src/server-lite.js` 负责静态文件白名单、已发布索引读取、显式刷新合并和来源发布。`src/server-core.js` 共用来源采集、导入互斥、活动通知和生命周期。历史 HTTP 接口与兼容统计分别按需载入 `src/server-history.js` 和 `src/server-usage.js`。两者共用当前服务的快照和执行器。
- `src/usage-executor-lite.js` 选择子进程入口、内存与空闲时限。两版共用 IPC、排队、锁与关闭机制。已有超时和堆大小保持不变。
- `public/lite/runtime.js` 只读已发布数据，显式刷新后读取最新选择。活动流用 `watch=0`，不安装文件监听器。`public/dashboard-activity.js` 共享活动状态、查询参数和 SSE 传输。

常规测试缩短空闲等待。下列命令在临时来源追加 37 个 token，保持 SSE 连接两分钟，检查来源读取次数、心跳、并发手刷和中途断连。测试结束后恢复环境变量。

~~~powershell
$previousIdle = $env:LITE_IDLE_TEST_MS
try {
    $env:LITE_IDLE_TEST_MS = '120000'
    node --test --test-name-pattern='published dashboard reads' test/lite-server.test.js
    if ($LASTEXITCODE) { throw "空闲验收失败" }
} finally {
    $env:LITE_IDLE_TEST_MS = $previousIdle
}
~~~

## 验收范围

- `test:lite` 运行独立性、数据、HTTP、浏览器和基准自检。`test/lite-isolation.test.js` 只复制 [运行清单](runtime-files.mjs) 中的文件到空目录，没有 Waifu 专属源码、资源、原生助手、构建脚本或 node_modules。在该目录中用真实 CLI 走空库、手动刷新、并发读取、重启和摘要。其余测试在源码树运行。静态检查需要 TypeScript，前端验收使用 [独立浏览器定位器](../../test-support/browser-runtime.mjs)。
- `test:lite:interop` 单独运行需要两版的正向对照、历史格式与附件、WAL、旧命令、来源识别与登记迁移。Windows 归档维护用例需要匹配的原生助手和支持文件租约的本地卷。套件复用项目原测试环境。
- 在没有本地浏览器时，浏览器测试可跳过。CI 和显式指定 `--browser` 的基准必须具备浏览器。可通过 `AGENT_USAGE_PLAYWRIGHT_MODULE` 和 `AGENT_USAGE_EDGE_PATH` 指定 Playwright 入口与 Edge 可执行文件。桌面测量固定 1920×1080、en-US、Asia/Shanghai。服务端使用本机时区，记录于 JSON。
- 新契约已接入 Windows 固定批次。CI 用小样本验证测量逻辑、输出结构和统计正确性，不在共享 runner 上以毫秒数判定性能。

### 如何更新依赖边界

运行期已批准的 Lite 专属文件放在 `liteOwnedFiles`，双方共同使用的文件在 `liteRuntimeFiles` 其余项中。共享代码不得反向引用 Lite。新增模块时核对调用者与归属，再修改清单并运行负例。新增 HTTP 资源需同时核对 `LITE_PUBLIC_FILES` 和浏览器请求。终端、浏览器、运行时和开发期依赖需要分别审查。运行清单不含 ZIP 的别名副本、元信息附件和原生构建输入。

[静态测试](../../test/lite-dependencies.test.js) 从 CLI 入口遍历导入、导出、动态加载、相对 URL、服务端静态清单及 HTML/CSS/SVG。已知有条件的旧历史格式调用按文件、加载方式、分支和次数逐条约束。任何新增例外都要有对应的隔离运行证据。动态构造的任意网络路径无法单凭静态图证明安全，保留浏览器与独立目录实测。

归档候选与皮肤注册表两项缺口有强制回归测试。[收集器测试](../../test/lite-release-inputs.test.js) 在缺少 Waifu 的目录中验证清单、入口映射、原生回执和越界文件。[发布测试](../../test/lite-release.test.js) 覆盖独立改版、清单被篡改、选择错误及导出工具的依赖范围。

## 复跑与比较

`bench:lite` 输出一个 JSON 文档。使用 `npm.cmd run --silent` 可以避免 npm 脚本标题混入标准输出。保留原始 JSON 时请输出到仓库外的独立文件。默认 medium、3 次新建和重开、每组 10 次、空闲 30 秒，无浏览器。`--starts` 范围 1–100，`--samples` 为 1–1000，`--idle-ms` 为 1–3600000。可快速自检或单独检验较大规模。

~~~powershell
npm.cmd run --silent bench:lite -- --size=small --starts=1 --samples=1 --idle-ms=150
npm.cmd run --silent bench:lite -- --size=large --starts=3 --samples=10 --idle-ms=30000
~~~

| 规模 | 起始事件数 | 初始总 token | 每文件额外事件 | 冷段事件 |
|---|---:|---:|---:|---:|
| small | 4 | 310 | 0 | 2 |
| medium | 20,004 | 740,310 | 5,000 | 10,000 |
| large | 100,004 | 3,700,310 | 25,000 | 50,000 |

四个隔离 Codex 会话以本次运行的 `nowUtc` 为时间基准，初始记录每隔 24 小时一条，最后一条在一分钟前。medium 和 large 在第一条之前增加约 83 天的数据，轮排间隔分别为 360 秒和 72 秒。每条增加 37 个仅已知 input 的 token，不改变命中率分母。主测试使用 Lite 默认的 92 日活动库。每次看板读校验五项总量、事件数、会话数、命中率 1/3 和周期总量。追加每轮 1 条，跨版本比较要保持相同 samples。完整历史读取在临时目录的独立旧格式库上测量，按同一组原始日志重新建库，归档后另比较明细、时间轴、模型及渠道。

| 字段 | 口径 |
|---|---|
| `host` / `config` | 当前提交、运行清单内容 SHA-256、现有助手 SHA-256、Node、SQLite、CPU、内存、系统、时区与样本数。工作树内容可能与提交不同，按摘要核对 |
| `durationsMs` | 每组原始毫秒值、n、p50、p95、最大值。分位数为排序后第 ceil(p×n) 项。n 小于 20 时 p95 等于最大观测值 |
| `coldToData` / `reopenToData` | 前台 CLI spawn 到首次完整 all 数据。冷启动使用新库，含预期 409、显式 POST 和首读。重开复用已建库。没有清 OS 文件缓存 |
| `hotRead` / `refreshPost` / `refreshCycle` | 已发布 all 读、只刷新、刷新后再读。四路并发计到最慢完成。After450 组等待 450 ms 再开始计时。appendCycle 包含文件追加 |
| `compatibilityRead` / `data.cacheReads` | 普通兼容查询先读一次，再记录每次响应的 x-summary-cache。与首屏 published 查询分开 |
| `sqliteWindow` / `data.factPlan` | 主库关闭后只读重开，初始记录范围内按来源和会话去重并求和，不含追加。记录执行计划，计时不含 prepare |
| `rolloverRead` / `data.rollover` | 隔离活动库预热后，将测试时钟推进到最早一天刚好过期。计时包含清理与一次后端看板读取，不含进程或 HTTP。用原始 SQL 核对过期和剩余量。`replayedEvents` 只统计“全部”汇总重读的保留事件，须为零 |
| `firstHistoryRead` / `historyRead` / `fourHistoryReads` | 独立旧格式库提交单个冷段后启动服务并刷新。首次为单次观测，后两者为重复读取与四路并发纯读。重建与归档制作时间不计入查询 |
| `resources` | 单独用新库采集一次。CLI 和 worker 约每 20 ms 采样 RSS，按时间对齐最新有效观测，进程退出即移除。另报各进程峰值和整个进程累计 CPU。首次读后保留一条 watch=0 SSE，等 750 ms，停止 CLI 周期采样后记录空闲起止 RSS、CPU 和期间存在的 worker 数。空闲百分比相对单核，计时分辨率可能给出 0 |
| `browser` | 一个浏览器，每轮新上下文，导航前等待 450 ms。FCP、全部及手刷按钮可用、今日数据可用均从导航计。allReadyMs 从真实点击开始。初次导航和含点击的请求数、静态解码正文大小分开统计，排除 API 正文和响应头 |

RSS 近似峰值可能漏掉极短峰值或重复计共享页，未计浏览器、原生进程和测试驱动。不同设备、时区、样本数、来源构成和构建形态不可直接作优化结论。正式比较应在同机、同参数、相同原生助手下交错运行前后版本，至少三批，保留失败和慢样本。统计不一致时先调查正确性，不接受性能结果。
