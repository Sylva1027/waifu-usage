# 开发指南

简体中文 · [English](03-development.en.md)

项目使用 Node.js ESM、SQLite 和浏览器原生 JavaScript。开发命令见 [package.json](../package.json)。Lite 的产品版本由 [lite/package.json](../lite/package.json) 独立管理。

## 环境与启动

运行要求为 Node.js `>=26.13.0 <27`。运行时没有生产 npm 依赖；开发依赖用于类型检查、格式检查和配色工具。

Windows 使用 PowerShell 7（`pwsh`），在仓库根目录执行：

```powershell
npm.cmd ci
node src/cli.js run
```

源码 `src/cli.js` 默认运行 Waifu，`npm run serve` 使用同一入口。开发 Lite 可运行：

```powershell
node src/cli-lite.js run --port 3766 --home-dir ./output/lite-home --state-file ./output/lite-services.json
```

并行实例使用独立端口、用户数据根目录和服务注册文件。`--home-dir` 会影响默认数据与配置位置，不只是筛选来源。正式运行包的两版入口均为 `node src/cli.js run`。

`--host` 或 `HOST` 可以绑定局域网地址或主机名。通配绑定时，CLI 打印本机访问地址，局域网客户端使用服务机器的实际地址和监听端口。局域网直连没有账户认证，开放绑定限于受信任网络。反向代理需先校验浏览器端来源，再按后端监听地址和端口转发 Host 与 Origin。

Waifu 的主命令为 `waifu-usage`，Lite 为 `agent-usage`，两版均保留 `waifu-agent-usage`、`codex-usage` 和 `cud` 别名。解压运行包不会自动把这些命令加入 `PATH`。

## 代码入口

| 根目录 | 用途 |
| --- | --- |
| [src/](../src/) · [public/](../public/) | CLI、服务与数据处理；浏览器页面和随包分发的资源。 |
| [native/](../native/) · [scripts/](../scripts/) | Windows 助手源码；构建、打包、验收脚本。 |
| [test/](../test/) · [test-support/](../test-support/) | 测试用例、夹具和独立参考实现。 |
| [docs/](README.md) · [.github/workflows/](../.github/workflows/) | 项目文档；CI 与发布工作流。 |
| `authoring/` | 本机作者原件。角色 PNG 放在 `skins/light/` 和 `skins/dark/`，徽章原稿和收图清单放在 `badges/`。 |
| `output/` · `.tmp/` | 本机构建与验收产物；临时工作目录。`.tmp/` 下可能有已注册的 Git worktree，可用 `git worktree list` 核对。 |

- [src/cli-core.js](../src/cli-core.js)、[src/server-core.js](../src/server-core.js)：共享 CLI、HTTP、刷新与历史操作；各版入口组合自己的功能。
- [src/usage-sources.js](../src/usage-sources.js) 与各 `*-usage.js` 负责来源发现、解析和标准事件。[src/usage-core.js](../src/usage-core.js) 在共享统计上组合 Waifu 计价。
- [src/usage-fact-store.js](../src/usage-fact-store.js)：事实、迁移、来源与索引；[src/usage-reader.js](../src/usage-reader.js)负责已提交视图的查询。
- [src/usage-executor-client.js](../src/usage-executor-client.js)：独立计算进程；[src/waifu/](../src/waifu/)提供 Waifu 扩展。
- [src/history-archive.js](../src/history-archive.js)、[src/history-backup.js](../src/history-backup.js)：历史包和备份；[格式与操作](history-retention.md)。
- [src/pricing.js](../src/pricing.js)、[public/pricing-models.js](../public/pricing-models.js)：Waifu 计价与价格模型映射。
- [public/app.js](../public/app.js)、[public/lite/](../public/lite/)：两版页面；[public/dashboard-runtime.js](../public/dashboard-runtime.js)提供共享交互。
- 测试夹具的来源与更新约定见[夹具说明](../test/fixtures/README.md)。

用量口径见[数据来源](10-data-sources.md)，角色资源与配色见[皮肤维护](13-skins.md)。新增来源需同时接入发现、解析、索引、导入标签、渠道归组、额度筛选和中英文字典，并补来源及三路一致性测试。

Lite 的页面、样式和用量后端独立组合；公共模块不依赖 Waifu 的计价、分享或成就运行时。历史格式验证仍须保留旧包声明的附件。冻结和导入实例从固定视图读取统计。

## 检查与测试

独立执行器持有写连接，并发同步请求合并，页面读取已发布的视图。执行器崩溃时，在途请求返回可重试的 `EXECUTOR_EXITED`，下一次请求触发一次重启。`close()` 支持重复调用。相关断言见[执行器隔离](../test/w1-executor.test.js)、[发布视图](../test/q3-published-projection.test.js)和[故障恢复](../test/w3-fault.test.js)。

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run visuals:build:runtime -- --check
npm.cmd run format:check
npm.cmd run skins:check

# 选择受影响的测试
node scripts/test.mjs test/usage-core.test.js test/usage-store.test.js

# 完整测试
npm.cmd test -- --test-reporter=spec --test-concurrency=4 --test-timeout=720000
```

测试使用 Node 内置 `node:test`。以退出码及通过、失败、跳过汇总判断结果。使用隔离 home 和 fixture，避免读写日常用量数据库。

复验引用 `tools/out` 的历史实验时，在隔离副本中使用该次记录的快照并核对哈希。SQLite 只读连接也可能生成 WAL 辅助文件。多任务并行开发时各用独立分支和 worktree，由一个会话协调暂存与提交，提交前用 `git diff --cached` 核对受测内容。

浏览器测试通过 `AGENT_USAGE_PLAYWRIGHT_MODULE` 指定已安装 Playwright 的 `index.mjs`，可用 `AGENT_USAGE_EDGE_PATH` 指定 Edge。浏览器依赖只用于开发。原生行为测试可用 `Q6_TEST_HELPER` 指定助手，构建测试由 `AGENT_USAGE_TEST_NATIVE_BUILD=1` 启用。完整命令与环境见 [CI](../.github/workflows/ci.yml)。

纯文档 PR 由[变更检查脚本](../scripts/ci-changes.mjs)核对新增的 Markdown 链接和已删除文件的引用，检查通过后直接汇总，无需 Windows 运行器。Lite 专属改动会在仓库外导出源码，用独立工具链测试、打包和验收。涉及共享逻辑或无法确定归属时会检查两版。手动选择 `edition=lite` 可以单独检查 Lite。

Windows 先为每个入选版本构建助手和 ZIP，核对回执并通过真实浏览器验收。随后 Windows 回归与 Ubuntu、macOS 验收并行。每台 POSIX 主机检查原始 Windows ZIP，双版任务先独立验证 Lite，再安装 Waifu 依赖并检查跨版互读。PR 的 `test (26.13.0)` 要求分类成功且所有应运行的 Windows 任务通过。

选测 PR 在 Integration 里先运行改动关联的测试，Core 同时运行固定回归。Core 先跑服务等常规测试，再单独运行成就对话框浏览器测试，以免渲染和服务关停争抢资源。全量 Waifu 检查分为 Integration、两片 Full 和两片 Browser。可在 PowerShell 7 用 `./scripts/ci-windows-tests.ps1 Full-1` 重现单片，省略编号可运行整组。调色板作用域和原生助手环境见 [CI](../.github/workflows/ci.yml)。浏览器回归保留正式皮肤的对比度和交互检查。修改调色板工具、配色定义或皮肤素材时，CI 还会检查候选生成、重试和评审流程。每周检查、手动选择 `edition=both` 和双版发布候选也包含这些测试。依赖本地原稿或历史证据的用例可在素材齐备时用 `node scripts/test.mjs "--test-name-pattern=^Author assets:" "test/skin-palette-review-*.test.js"` 运行。

用已登录的 GitHub CLI 运行 `node scripts/ci-profile.mjs <运行编号> [其他编号...]`，可比较首次尝试的总耗时、任务累计秒数、排队和首次失败时间。加 `--json` 可查看各步骤时间线。[CI 实验记录](ci/2026-12-26.md)列出了样本、计算方法与复验步骤。

[候选工作流](../.github/workflows/release.yml)默认验收双包。仅验收 Lite 时运行 `gh workflow run release.yml --ref <tag> -f edition=lite`。候选沿用 Windows 构建的 ZIP，并核对 Windows、Ubuntu、macOS 的解包回执、跨版互读和短时稳定性。两小时长稳与回滚步骤见 [Lite 验收说明](../scripts/lite/README.md)。工作流只生成候选，正式发布另行审批。

首页按横向空间充足的桌面环境验收，检查鼠标与键盘操作、焦点恢复及减少动态效果。指标卡以视觉变化表达纪录，日期、周期和比较对象放在详情或辅助描述中。机制和费用口径同样放在用户主动展开的详情里。分享 PNG 单独检查手机上的阅读效果。

## Windows 助手

构建需要 PowerShell 7、Rust/Cargo 和 Windows 主机工具链所需的链接器：

```powershell
npm.cmd run native:build
npm.cmd run native:check
```

产物为 `native/windows-source-proof/bin/windows-source-proof.exe` 和相邻的 `windows-source-proof.build.json`，两者一起分发。`native:check` 只读校验源码与二进制摘要，不需要 Rust；普通运行也不调用编译器。

助手利用已有 NTFS 变更日志加速来源核验，并提供归档读取租约。缺少来源证明时回退到内容核验；显式归档压实需要可用的文件租约。助手不会启用系统 journal。更多构建参数见[助手说明](../native/windows-source-proof/README.md)。

## 打包

在完成检查并准备好匹配的 Windows 助手后执行：

```powershell
npm.cmd run native:check
npm.cmd run package:release -- output/releases-check
npm.cmd run package:check -- output/releases-check --browser
```

输出目录须为 `output/` 下尚不存在的新目录。双包验收分别生成 `2.01-waifu.zip` 和 `2.0-lite.zip`。仅构建 Agent Usage v2 时，使用 `npm.cmd run package:lite` 和 `npm.cmd run package:lite:check -- --browser`，默认输出到 `output/releases-lite/`。

打包脚本收集实际依赖、各版页面资源、许可和 Windows 助手，不包含用户数据、开发依赖或作者 PNG。生成的 `release-manifest.json` 保存 ZIP 与逐文件 SHA-256。`package:check` 校验实际解包内容并运行隔离 HTTP 检查，`--browser` 追加浏览器检查；省略该参数只运行包与 HTTP 检查。

用 `skins:check` 验证发布资源。重新生成资源清单或运行 `skins:check:sources` 核对原稿时，需要在本机准备 PNG，见[皮肤维护](13-skins.md)。用户安装与数据迁移见[升级说明](15-delivery-upgrade.md)。

## 历史记录

- [Node 26 审计与整改验收条件](https://github.com/Sylva1027/waifu-usage/blob/98a56a6e0c93afe208f02177e0b98b205c903810/docs/node26-audit-remediation.md)。包含来源去重、计价和旧库迁移的回归样例。
- Motion Glass 迁移的[桌面验收报告](https://github.com/Sylva1027/waifu-usage/blob/5736bc93a0e87ff210d2c39c39ea6d57f838a14b/docs/waifu-motion-glass-implementation.md)与[旧材质退役清单](https://github.com/Sylva1027/waifu-usage/blob/5736bc93a0e87ff210d2c39c39ea6d57f838a14b/docs/waifu-motion-glass-retirement.md)保留了当时的实测结果。报告中的 `output/` 路径指向当时的本机产物。
