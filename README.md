# Waifu Usage

简体中文 · [English](README.en.md)

Waifu Usage 是由 Sylva1027 独立维护的本地 AI 编程用量看板。汇总多个 AI 编程工具的用量，看清 Token 消耗、模型分布和使用趋势；通过角色皮肤、分享卡片与成就，让每天的使用记录也能有自己的风格。

![Waifu Usage 中英文看板](docs/images/dashboard-bilingual.png)

## Waifu v1.5 支持的 Harness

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

## 下载

- [**Waifu Usage v1.5（完整版）**](https://github.com/Sylva1027/waifu-usage/releases/download/v1.5/1.5-waifu.zip) · 包含费用估算、角色皮肤、分享与成就。
- [**Agent Usage v1.0a（轻量版）**](https://github.com/Sylva1027/waifu-usage/releases/download/v1.0a/1.0a-lite.zip) · 专注用量统计与趋势，简洁的深色界面，保留历史管理。

[查看所有版本](https://github.com/Sylva1027/waifu-usage/releases)

当前源码中的 **Agent Usage** 独立保留含今天在内的最近 **92 天**。在“全部”里点击周柱即可查看每天的用量。Waifu 继续保留长期历史。两版首次分库及历史转移见[升级说明](docs/15-delivery-upgrade.md#切换-waifu-与-lite)。

<details>
<summary>让 Agent 帮你安装</summary>

```text
请在我的电脑上安装并启动以下仓库的用量看板：
https://github.com/Sylva1027/waifu-usage

1. 询问我要 Waifu Usage（完整版），还是 Agent Usage（轻量版）。
   使用项目首页「下载」中所选版本的 ZIP 链接。
2. 检查 Node.js 是否满足 package.json 中的 engines.node 要求。
   需要安装时，从 https://nodejs.org/dist/latest-v26.x/ 安装 Node.js 26 LTS，并用 node -v 确认。
3. 将程序放到固定目录。
   如果已有安装，先按仓库升级文档保留用量数据、来源配置和成就档案，再更新程序文件。
4. 在安装目录运行 node src/cli.js dashboard。
   使用 Lite 源码时，运行 node src/cli-lite.js dashboard。
5. 打开看板，确认启动的是所选版本。告诉我安装目录、实际访问地址和停止命令。
```

</details>

### 手动安装

安装 [Node.js 26 LTS](https://nodejs.org/dist/latest-v26.x/)（最低 26.13.0），下载所选版本，解压后在目录中打开终端。支持的运行环境见[开始使用](docs/01-getting-started.md)。

```bash
node src/cli.js dashboard
```

命令在后台启动服务并打开浏览器。在来源管理中扫描并导入日志。运行包无需 `npm install` 或编译，用 `node src/cli.js stop` 停止服务。 [开始使用](docs/01-getting-started.md)

## 功能一览

- **用量统计。** 查看输入、输出、推理、缓存读取与命中率，按模型或仓库搜索和查看明细，了解 Token 都花在哪里。
- **趋势与额度。** 按日、周、月或自定义日期查看用量，与上一周期比较。今日趋势支持昨日平均、7 日平均和近 30 日同期分布。支持查看 Codex 当前和上一轮 5 小时／每周额度窗口内的用量。
- **费用估算。** 按模型 API 单价估算用量对应的费用，以美元或人民币查看。价目与汇率自动更新，也可手动调整。
- **角色与主题。** 八款皮肤各有深浅配色和首页环境，普通用量分享卡可选择是否显示角色。界面支持中英文。
- **分享卡片。** 将当前用量生成 3:4 竖版或 4:3 横版图片，自选指标与图形，一键复制或保存。
- **成就徽章。** 42 项成就记录你的使用里程碑，查看进度、收集徽章，回顾每次达成的日期。详见[成就说明](docs/achievements.md)。
- **来源与历史。** 扫描本机日志或导入其他目录，自动刷新，也可暂停当前视图。支持历史备份、导入与恢复，方便长期保留和转移使用记录。

<details>
<summary>看板功能截图</summary>

![费用估算与模型价格设置](docs/images/pricing.png)
![角色皮肤与主题选择](docs/images/themes.png)
![横版分享卡片预览](docs/images/share-landscape.png)
![成就与徽章](docs/images/achievements.png)
![数据来源管理](docs/images/sources.png)

</details>

<details>
<summary>成就分享卡预览</summary>

<p align="center">
  <a href="docs/images/achievement-share-deepseek-light.png"><img src="docs/images/achievement-share-deepseek-light.png" width="48%" alt="DeepSeek 浅色中文成就分享卡"></a>
  <a href="docs/images/achievement-share-claude-dark-en.png"><img src="docs/images/achievement-share-claude-dark-en.png" width="48%" alt="Claude 深色英文成就分享卡"></a>
</p>

</details>

## 文档

[使用指南](docs/01-getting-started.md) · [数据来源](docs/10-data-sources.md) · [备份与转移](docs/history-retention.md) · [升级说明](docs/15-delivery-upgrade.md) · [开发文档](docs/03-development.md) · [文档索引](docs/00-index.md)

## 致谢与许可

本项目最初基于 [Codex Usage](https://github.com/DhWU-coder/codex-usage)，此后围绕多 Agent 数据接入、统计架构、历史保留和个性化体验持续独立开发。感谢原作者提供的基础。

部分角色形象来自 [ZipZipPipe](https://space.bilibili.com/4168597)，感谢其创作。项目来源、贡献与素材署名见 [CREDITS.md](CREDITS.md)。

项目代码采用 [MIT License](LICENSE)，保留原作者及本项目贡献的版权声明。
