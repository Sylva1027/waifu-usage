# 开发指南

简体中文 · [English](03-development.en.md)

项目使用 Node.js ESM、SQ

## 环境与启动

运行要求为 Node.js `>=26.13.0 <27`。运行时没有生产 npm 依赖；开发依赖用于类型检查、格式检查和配色工具。

Windows 使用 PowerShell 7（`pwsh`），在仓库根目录执行：

```powershell
npm.cmd ci
node src/cli.js run --home-dir ./output/dev-home
```

上面的命令使用独立的开发目录在前台运行。后台启停时使用同一个主目录。

```powershell
node src/cli.js dashboard --home-dir ./output/dev-home
node src/cli.js stop --home-dir ./output/dev-home
```

当前源码将数据、配置和服务注册信息保存在 `<home>/.waifu-usage/`。使用新目录可以验证首次启动。若要沿用 v2.01 的主目录，请先[备份原有数据](15-delivery-upgrade.md)。

`--host` 或 `HOST` 可以绑定局域网地址或主机名。通配绑定时，CLI 打印本机访问地址，局域网客户端使用服务机器的实际地址和监听端口。局域网直连没有账户认证，开放绑定限于受信任网络。反向代理需先校验浏览器端来源，再按后端监听地址和端口转发 Host 与 Origin。

命令入口为 `waifu-usage`，保留 `codex-usage` 和 `cud` 别名。解压 ZIP 不会自动修改 `PATH`。

## 代码入口

| 根目录 | 用途 |
| --- | --- |
| [src/](../src/) · [public/](../public/) | CLI、服务与数据处理；浏览器页面和随包分发的资源。 |
| [native/](../native/) · [scripts/](../scripts/) | Windows 助手源码；构建、打包、验收脚本。 |
| [test/](../test/) · [test-support/](../test-support/) | 测试用例、夹具和独立参考实现。 |
| [docs/](README.md) · [.github/workflows/](../.github/workflows/) | 项目文档；CI 与发布工作流。 |
| `authoring/` | 本机作者原件。角色 PNG 放在 `skins/light/` 和 `skins/dark/`，徽章原稿和收图清单放在 `badges/`。 |
| `output/` · `.tmp/` | 本机构建与验收产物；临时工作目录。`.tmp/` 下可能有已注册的 Git worktree，可用 `git worktree list` 核对。 |

- [src/cli-core.js](../src/cli-core.js) 管理服务启停，[src/server-core.js](../src/server-core.js) 处理 HTTP 请求、刷新和历史操作。
- [src/usage-sources.js](../src/usage-sources.js) 与各 `*-usage.js` 负责来源发现、解析和标准事件。[src/usage-core.js](../src/usage-core.js) 在共享统计上组合 Waifu 计价。
- [src/usage-fact-store.js](../src/usage-fact-store.js)：事实、迁移、来源与索引；[src/usage-reader.js](../src/usage-reader.js)负责已提交视图的查询。
- [src/usage-executor-client.js](../src/usage-executor-client.js)：独立计算进程；[src/waifu/](../src/waifu/)提供 Waifu 扩展。
- [src/history-archive.js](../src/history-archive.js)、[src/history-backup.js](../src/history-backup.js)：历史包和备份；[格式与操作](history-retention.md)。
- [src/pricing.js](../src/pricing.js)、[public/pricing-models.js](../public/pricing-models.js)：Waifu 计价与价格模型映射。
- [public/app.js](../public/app.js) 加载看板，[public/dashboard-runtime.js](../public/dashboard-runtime.js) 处理交互和刷新。
- 测试夹具的来源与更新约定见[夹具说明](../test/fixtures/README.md)。

用量口径见[数据来源](10-data-sources.md)，角色资源与配色见[皮肤维护](13-skins.md)。新增来源需同时接入发现、解析、索引、导入标签、渠道归组、额度筛选和中英文字典，并补来源及三路一致性测试。

[src/profile.js](../src/profile.js) 负责升级时的暂存和校验。[历史交换测试](../test/history-transfer.test.js) 使用固定的合成历史包，在单独检出的仓库中验证格式兼容。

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

浏览器测试通过 `WAIFU_USAGE_PLAYWRIGHT_MODULE` 指定已安装 Playwright 的 `index.mjs`，可用 `WAIFU_USAGE_EDGE_PATH` 指定 Edge。浏览器依赖只用于开发。原生行为测试可用 `Q6_TEST_HELPER` 指定助手，构建测试由 `WAIFU_USAGE_TEST_NATIVE_BUILD=1` 启用。完整命令与环境见 [CI](../.github/workflows/ci.yml)。

[变更检查脚本](../scripts/ci-changes.mjs) 对纯文档改动检查新增链接和已删除文件的引用。选测 PR 在 Integration 中先运行关联测试，Core 并行运行固定回归。无法匹配测试的改动执行全量检查。

Windows 编译原生助手，生成一份 ZIP。Windows、Ubuntu 和 macOS 都用这份 ZIP 检查 CLI、HTTP 和双语页面。POSIX 测试覆盖历史交换、归档压实、SQLite 来源稳定性和目录升级。

具备本地原稿时，可运行 `node scripts/test.mjs "--test-name-pattern=^Author assets:" "test/skin-palette-review-*.test.js"` 核对。

用已登录的 GitHub CLI 运行 `node scripts/ci-profile.mjs <运行编号> [其他编号...]`，可比较首次尝试的总耗时、任务累计秒数、排队和首次失败时间。加 `--json` 可查看各步骤时间线。详见[CI 说明](ci/README.md)。

[候选工作流](../.github/workflows/release.yml) 核对 ZIP 摘要和三份平台验收记录，保留已测试的构建供复核，不会自动公开 GitHub Release。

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

输出目录须为 `output/` 下尚不存在的新目录，默认使用 `output/releases/`。文件名为 `<releaseVersion>-waifu.zip`，带 `-dev` 的文件是未发布构建。

ZIP 包含运行代码与资源、Windows 助手及校验所需的构建输入和回执、许可与署名。项目文档、研究材料、预览和制作工具不随包分发。`release-manifest.json` 和 `acceptance-browser.json` 单独存放在 ZIP 旁。

用 `skins:check` 验证发布资源。重新生成资源清单或运行 `skins:check:sources` 核对原稿时，需要在本机准备 PNG，见[皮肤维护](13-skins.md)。用户安装与数据迁移见[升级说明](15-delivery-upgrade.md)。

## 历史记录

- [Node 26 审计与整改验收条件](https://github.com/Sylva1027/waifu-usage/blob/98a56a6e0c93afe208f02177e0b98b205c903810/docs/node26-audit-remediation.md)。包含来源去重、计价和旧库迁移的回归样例。
- Motion Glass 迁移的[桌面验收报告](https://github.com/Sylva1027/waifu-usage/blob/5736bc93a0e87ff210d2c39c39ea6d57f838a14b/docs/waifu-motion-glass-implementation.md)与[旧材质退役清单](https://github.com/Sylva1027/waifu-usage/blob/5736bc93a0e87ff210d2c39c39ea6d57f838a14b/docs/waifu-motion-glass-retirement.md)保留了当时的实测结果。报告中的 `output/` 路径指向当时的本机产物。
