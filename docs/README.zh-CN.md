<p align="right"><a href="../README.md">English</a> · <strong>简体中文</strong></p>

# Token 都花在哪了？

在本机汇总 Codex、Claude Code 等 9 款 AI 编程工具的用量，按模型和仓库查明细。

![Waifu Usage](images/readme/waifu-header.webp)

[**下载 Waifu v2.01 ZIP**](https://github.com/Sylva1027/waifu-usage/releases/download/waifu-v2.01/2.01-waifu.zip)　**长期保留**，自动刷新，可暂停。按模型估算费用，制作角色分享卡。

<details>
<summary><strong>让 Agent 安装 Waifu</strong>　展开复制指令</summary>

```text
请用下方官方 ZIP 在本机安装并启动
Waifu Usage v2.01。
https://github.com/Sylva1027/waifu-usage/releases/download/waifu-v2.01/2.01-waifu.zip

1. 用 node -v 检查 Node.js 版本。
   要求 >=26.13.0 且 <27。如需安装，请使用
   https://nodejs.org/dist/latest-v26.x/
2. 解压到新的固定目录，核对 package.json。
   name 必须是 waifu-usage，
   version 必须是 2.0.1，不符就停止。
   无需 npm install 或编译。
3. 如果已有安装，先按指南停止旧实例，
   完整备份数据和外置历史，保留旧程序。
   沿用原数据目录和启动参数。
   https://github.com/Sylva1027/waifu-usage/blob/main/docs/15-delivery-upgrade.md
4. 在新目录运行
   node src/cli.js dashboard
   打开返回的地址，确认显示的是
   Waifu Usage。
5. 告诉我安装目录、访问地址和停止命令。
```

</details>

![Agent Usage（Lite）](images/readme/lite-header.webp)

[**下载 Lite v2 ZIP**](https://github.com/Sylva1027/waifu-usage/releases/download/v2/2.0-lite.zip)　**滚动保留 92 天**（含今天），手动刷新。点开一周，按天对比模型用量。

<details>
<summary><strong>让 Agent 安装 Lite</strong>　展开复制指令</summary>

```text
请用下方官方 ZIP 在本机安装并启动
Agent Usage v2（Lite）。
https://github.com/Sylva1027/waifu-usage/releases/download/v2/2.0-lite.zip

1. 用 node -v 检查 Node.js 版本。
   要求 >=26.13.0 且 <27。如需安装，请使用
   https://nodejs.org/dist/latest-v26.x/
2. 解压到新的固定目录，核对 package.json。
   name 必须是 agent-usage，
   version 必须是 2.0.0，不符就停止。
   无需 npm install 或编译。
3. 如果已有安装，先按指南停止旧实例，
   完整备份数据和外置历史，保留旧程序。
   沿用原数据目录和启动参数。
   https://github.com/Sylva1027/waifu-usage/blob/main/docs/15-delivery-upgrade.md
4. 在新目录运行
   node src/cli.js dashboard
   打开返回的地址，确认显示的是
   Agent Usage。
5. 告诉我安装目录、访问地址和停止命令。
```

</details>

<details>
<summary><strong>手动安装</strong>　解压后用 Node.js 26 启动</summary>

安装 [Node.js 26](https://nodejs.org/dist/latest-v26.x/)（26.13.0 或更高的 26.x）。已有安装请先[停用旧版并备份](15-delivery-upgrade.md)。解压所选 ZIP，在解压目录运行以下命令，无需安装依赖或编译。

```sh
node src/cli.js dashboard
```

浏览器打开后，在「数据来源」中勾选要统计的目录，点「导入」。

要停止后台服务，在同一目录运行以下命令。

```sh
node src/cli.js stop
```

如果启动时指定了 `--state-file`，停止时也要传入相同路径。

</details>

[首次导入](01-getting-started.md#首次导入) · [升级与切换](15-delivery-upgrade.md) · [备份](history-retention.md) · [发布记录](https://github.com/Sylva1027/waifu-usage/releases)

## 周三的 14.76M 是谁用的？

同一周的演示记录，两版都算出 **42.36M Token**。周三一天就超过了前一整周的 **14.42M**。

在 **Lite** 的「全部」里点开这一周，悬停在最高的柱子上。`gpt-5.4` 用了 **10.33M**，占当天的七成。

[![Lite 显示 12 月 9 日共用 14.76M Token，其中 gpt-5.4 用了 10.33M](images/readme/chart.webp)](images/readme/chart.webp)

<details>
<summary>查看 Lite 的 92 天周视图和仓库对比</summary>

点一下右侧的模型名，可以单独查看它的走势。按 `Esc` 恢复。模型和仓库都能搜索、排序和展开查看。

[![Agent Usage v2 最近 92 天的周视图和模型、仓库对比](images/readme/weeks.webp)](images/readme/weeks.webp)

</details>

## 这次高峰花了多少钱？

在 **Waifu** 里选中周三和 `gpt-5.4`，切到「花销」看估算费用。点「查单价」核对[计价标准](11-pricing.md)。

[![Waifu v2 的 ChatGPT 浅色主题，锁定 12 月 9 日和 gpt-5.4 后查看花销分布](images/readme/cost.webp)](images/readme/cost.webp)

<details>
<summary>查看 Waifu 完整看板</summary>

Waifu 默认每分钟检查一次新记录。对比模型和仓库时，可以暂停「自动刷新」。

[![Waifu v2 的 ChatGPT 浅色看板，展示一周 42.36M Token、流速、模型分布和仓库对比](images/readme/waifu.webp)](images/readme/waifu.webp)

</details>

## 把这一周做成分享卡

竖版保留了周三的峰值，横版列出了 **35.81M** 缓存读取。两种版式会分别记住你选择的指标。

<p align="center">
<a href="images/readme/portrait.webp"><img width="35%" src="images/readme/portrait.webp" alt="Waifu v2 竖版分享卡，12 月 9 日的峰值和各模型用量"></a>
<a href="images/readme/landscape.webp"><img width="62.2%" src="images/readme/landscape.webp" alt="Waifu v2 横版分享卡，Token 构成、模型占比与缓存命中率"></a>
</p>

<details>
<summary>查看成就徽章与分享卡</summary>

Waifu 有 [42 项成就](achievements.md)。选一枚已获得的徽章，就能把达成日期和记录做成分享卡。下图是「Token 远征」银章的独立示例。

<p align="center">
<a href="images/readme/medals.webp"><img width="62.7%" src="images/readme/medals.webp" alt="Waifu v2 成就详情页中选中 Token 远征银章"></a>
<a href="images/readme/achievement.webp"><img width="34.2%" src="images/readme/achievement.webp" alt="ChatGPT 浅色主题的 Token 远征银章分享卡"></a>
</p>

用量卡和成就卡都可以选择[角色皮肤](13-skins.md)。

</details>

## 支持哪些工具？

两版都能从以下工具读取本机记录，也可以导入[项目用量日志](10-data-sources.md)。Codex 还可查看 5 小时和 7 天的额度窗口。

[Codex](data-sources/codex.md) · [Claude Code](data-sources/claude-code.md) · [OpenCode](data-sources/opencode.md) · [ZCode](data-sources/zcode.md) · [DSH](data-sources/dsh.md) · [WorkBuddy](data-sources/workbuddy.md) · [Hermes](data-sources/hermes.md) · [Oh My Pi](data-sources/omp.md) · [Antigravity (AGY)](10-data-sources.md#antigravity)

<details>
<summary>哪些记录会计入统计？</summary>

只统计勾选的来源。WorkBuddy 的 Auto 记录不计入统计。Antigravity 的 Desktop、IDE 和 CLI 目录均可自动扫描。详见[数据来源与统计口径](10-data-sources.md)。

</details>

[入门](01-getting-started.md) · [看板](12-dashboard.md) · [数据来源](10-data-sources.md) · [开发指南](03-development.md) · [索引](00-index.md)

---

由 [Sylva1027](https://github.com/Sylva1027) 独立维护。项目最初基于 [wudonghao 的 Codex Usage](https://github.com/DhWU-coder/codex-usage)，感谢原作者及贡献者。部分角色形象来自 [ZipZipPipe](https://space.bilibili.com/4168597)。[素材与署名](../CREDITS.md) · [MIT 代码许可](../LICENSE)
