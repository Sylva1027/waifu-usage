# Waifu Usage 持续集成

[CI 工作流](../../.github/workflows/ci.yml) · [候选包工作流](../../.github/workflows/release.yml) · [开发指南](../03-development.md)

## 每次改动会跑哪些检查

- 纯文档改动经过 [ci-changes.mjs](../../scripts/ci-changes.mjs) 检查链接。找不到比较基线、未知模块或工具链改动会触发全量检查。
- Windows 构建配套的原生助手并核对构建回执。代码需要通过类型、运行资源、静态分析和格式检查。打包任务只生成一份 ZIP 并从解包目录验证。
- Windows 的 Integration 覆盖服务启停、目录升级、历史交换和发布状态。选测 PR 运行 Core 以及受改动影响的其他用例。全量检查使用两组 Full 和两组 Browser。具体分组见 [ci-windows-tests.ps1](../../scripts/ci-windows-tests.ps1)。
- 原生文件追踪在临时 NTFS 卷上验收。Windows 执行需要真实文件租约的归档替换和回滚测试。
- Ubuntu 和 macOS 下载 Windows 产物，检查 CLI、HTTP、中英文页面、历史导入导出、压实恢复与 SQLite 来源稳定性。测试使用仓库内的合成历史样本，不读取日常实例。
- 手动运行 Release candidate 时，工作流保留同一份 ZIP、文件清单和三份验收记录。[check-candidate.mjs](../../scripts/check-candidate.mjs) 核对平台、哈希、版本、原生助手、语言、统计总量和备份恢复。工作流不创建公开 Release。

## 复核构建

在 Windows 上完成[本机构建](../03-development.md#打包)。下载 CI 产物时，将 ZIP、清单和 Windows 的 `acceptance-browser.json` 放进 `output/release-candidate/windows/`，两个 POSIX 验收文件分别放在 `output/release-candidate/ubuntu-24.04/` 与 `output/release-candidate/macos-15/`。在仓库根目录运行命令。

```sh
node scripts/check-candidate.mjs output/release-candidate
```

## 耗时与排队

用已认证的 GitHub CLI 运行 `node scripts/ci-profile.mjs <run-id>`。对比首次尝试的总耗时、任务累计时间、排队和首次失败步骤。没有分配到运行器的时间计入等待，不能作为测试耗时或验收通过的依据。改造前的测量方法和样本保留在[历史研究记录](https://github.com/Sylva1027/waifu-usage/blob/76c94473cdd71ced42d8094c4eba1e848e7c78a2/docs/ci/2026-12-26.md)中。
