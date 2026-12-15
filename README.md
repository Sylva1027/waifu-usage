# Waifu Usage · Agent Usage

简体中文 · [English](README.en.md)

在本机汇总 Codex、Claude Code、OpenCode 等 AI 编程工具的用量。按模型、仓库和时间查看 Token 花在哪里，追踪缓存命中率与 Codex 额度。两个版本由 Sylva1027 独立维护，均支持中文和英文。

## 下载

| 运行包 | 历史与刷新 | 主要功能 |
| --- | --- | --- |
| [**Waifu Usage v2**](https://github.com/Sylva1027/waifu-usage/releases/download/waifu-v2/2.0-waifu.zip)（完整版） | 长期保留，支持自动刷新与暂停 | 费用估算、历史趋势、角色皮肤、分享与成就 |
| [**Agent Usage v2**](https://github.com/Sylva1027/waifu-usage/releases/download/v2/2.0-lite.zip)（Lite） | 滚动保留近 92 天，手动刷新 | 深色看板、周视图、逐日用量、模型和仓库对比 |

[Waifu v2 发布说明](https://github.com/Sylva1027/waifu-usage/releases/tag/waifu-v2) · [Lite v2 发布说明](https://github.com/Sylva1027/waifu-usage/releases/tag/v2) · [所有版本](https://github.com/Sylva1027/waifu-usage/releases) · [升级与跨版本迁移](docs/15-delivery-upgrade.md)

## 让 Agent 帮你安装

展开所需版本，把整段指令复制给你的 Agent。

<details>
<summary>安装 Waifu Usage v2（完整版）</summary>

```text
请在我的电脑上安装并启动 Waifu Usage v2（完整版）。我已选定版本，直接使用这个官方 ZIP。
https://github.com/Sylva1027/waifu-usage/releases/download/waifu-v2/2.0-waifu.zip

1. 用 node -v 检查 Node.js，要求 >=26.13.0 且 <27。需要安装时从 https://nodejs.org/dist/latest-v26.x/ 获取。
2. 解压到新的固定目录，核对 package.json 为 waifu-usage 2.0.0。无需 npm install 或编译。
3. 如果已有安装，先按升级指南停止旧实例并备份数据，沿用原数据目录与启动参数。
   https://github.com/Sylva1027/waifu-usage/blob/main/docs/15-delivery-upgrade.md
4. 在新目录运行 node src/cli.js dashboard，打开实际返回的地址，确认页面为 Waifu Usage。
5. 告诉我安装目录、访问地址和停止命令。
```

</details>

<details>
<summary>安装 Agent Usage v2（Lite）</summary>

```text
请在我的电脑上安装并启动 Agent Usage v2（Lite）。我已选定版本，直接使用这个官方 ZIP。
https://github.com/Sylva1027/waifu-usage/releases/download/v2/2.0-lite.zip

1. 用 node -v 检查 Node.js，要求 >=26.13.0 且 <27。需要安装时从 https://nodejs.org/dist/latest-v26.x/ 获取。
2. 解压到新的固定目录，核对 package.json 为 agent-usage 2.0.0。无需 npm install 或编译。
3. 如果已有安装，先按升级指南停止旧实例并备份数据，沿用原数据目录与启动参数。
   https://github.com/Sylva1027/waifu-usage/blob/main/docs/15-delivery-upgrade.md
4. 在新目录运行 node src/cli.js dashboard，打开实际返回的地址，确认页面为 Agent Usage。
5. 告诉我安装目录、访问地址和停止命令。
```

</details>

### 手动安装

安装 [Node.js 26](https://nodejs.org/dist/latest-v26.x/)（26.13.0 或更高的 26.x），解压所选 ZIP，在解压目录运行以下命令。两个运行包均无需安装 npm 依赖或编译。

```bash
node src/cli.js dashboard
```

浏览器打开后，在来源管理中扫描并导入日志。用 `node src/cli.js stop` 停止后台服务。详见[开始使用](docs/01-getting-started.md)。

## Waifu Usage v2

![Waifu Usage v2 看板，按来源、模型与仓库显示示例用量](docs/images/waifu-v2.png)

- **追查用量高峰。** 在「流速」里点「峰值时段」，查看这段时间用了哪些模型，再切到「花销」核对费用和单价。
- **长期趋势与费用。** 对比昨日平均、7 日平均与近 30 日同期分布，按模型 API 单价估算美元或人民币花销。支持更新价目和汇率。
- **角色与分享。** 八款皮肤各有深浅配色和首页环境，可将用量生成 3:4 竖版或 4:3 横版分享卡。
- **成就与纪录。** 追踪 [42 项成就](docs/achievements.md)，收集徽章，查看达成日期和用量纪录。
- **自动刷新。** 自动检查来源变化，暂停后可在同一份用量快照上切换日期范围。

<details>
<summary>Waifu 功能截图</summary>

![角色皮肤与主题选择](docs/images/skin-picker.png)
![横版分享卡片预览](docs/images/share-v2.png)

</details>

<details>
<summary>成就分享卡预览</summary>

<p align="center">
  <a href="docs/images/achievement-share-deepseek-light.png"><img src="docs/images/achievement-share-deepseek-light.png" width="48%" alt="DeepSeek 浅色中文成就分享卡"></a>
  <a href="docs/images/achievement-share-claude-dark-en.png"><img src="docs/images/achievement-share-claude-dark-en.png" width="48%" alt="Claude 深色英文成就分享卡"></a>
</p>

</details>

## Agent Usage v2 · Lite

![Agent Usage v2 深色看板，按周显示 92 天示例用量及模型、仓库对比](docs/images/agent-usage-v2.png)

- **从一周看到每一天。** 在“全部”里点一根周柱查看每天的用量。也可以用方向键选周，按 `Enter` 展开。
- **追踪单个模型或渠道。** 悬停图例预览，点击锁定并放大查看，按 `Esc` 恢复。模型表和仓库表可以分别搜索、排序和展开明细。
- **自己决定何时同步。** 打开页面、切换日期时直接读取本地索引。点击刷新才同步已导入来源的新记录。
- **独立保留最近 92 天。** 包含今天。首次升级时从旧索引承接窗口内的用量，保留原库。需要长期保存的记录请在到期前[导出备份](docs/history-retention.md)。

## 两版支持的 AI 编程工具

<p>
  <a href="docs/data-sources/codex.md"><img src="docs/images/harnesses/codex.png" width="20" height="20" align="absmiddle" alt="">&nbsp;Codex</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="docs/data-sources/claude-code.md"><img src="docs/images/harnesses/claude-code.png" width="20" height="20" align="absmiddle" alt="">&nbsp;Claude&nbsp;Code</a><br>
  <a href="docs/data-sources/opencode.md"><img src="docs/images/harnesses/opencode.png" width="20" height="20" align="absmiddle" alt="">&nbsp;OpenCode</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="docs/data-sources/zcode.md"><img src="docs/images/harnesses/zcode.png" width="20" height="20" align="absmiddle" alt="">&nbsp;ZCode</a><br>
  <a href="docs/data-sources/dsh.md"><img src="docs/images/harnesses/dsh.svg" width="20" height="20" align="absmiddle" alt="">&nbsp;DSH</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="docs/data-sources/workbuddy.md"><img src="docs/images/harnesses/workbuddy.svg" width="20" height="20" align="absmiddle" alt="">&nbsp;WorkBuddy</a><br>
  <a href="docs/data-sources/hermes.md"><img src="docs/images/harnesses/hermes.png" width="20" height="20" align="absmiddle" alt="">&nbsp;Hermes</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="docs/data-sources/omp.md"><img src="docs/images/harnesses/omp.png" width="20" height="20" align="absmiddle" alt="">&nbsp;Oh&nbsp;My&nbsp;Pi</a><br>
  <a href="docs/10-data-sources.md#antigravity"><img src="docs/images/harnesses/agy.svg" width="20" height="20" align="absmiddle" alt="">&nbsp;AGY</a>
</p>

## 文档

[使用指南](docs/01-getting-started.md) · [数据来源](docs/10-data-sources.md) · [备份与转移](docs/history-retention.md) · [升级说明](docs/15-delivery-upgrade.md) · [开发文档](docs/03-development.md) · [文档索引](docs/00-index.md)

## 致谢与许可

本项目最初基于 [Codex Usage](https://github.com/DhWU-coder/codex-usage)，此后围绕多 Agent 数据接入、统计架构、历史保留和个性化体验持续独立开发。感谢原作者提供的基础。

部分角色形象来自 [ZipZipPipe](https://space.bilibili.com/4168597)，感谢其创作。项目来源、贡献与素材署名见 [CREDITS.md](CREDITS.md)。

项目代码采用 [MIT License](LICENSE)，保留原作者及本项目贡献的版权声明。
