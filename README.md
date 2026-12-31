<p align="right"><strong>English</strong> · <a href="docs/README.zh-CN.md">简体中文</a></p>

# Where do your tokens go?

Track Codex, Claude Code and seven more tools locally. Compare models and repos.

![Waifu Usage](docs/images/readme/waifu-header.webp)

[**Download Waifu v2.01 ZIP**](https://github.com/Sylva1027/waifu-usage/releases/download/waifu-v2.01/2.01-waifu.zip)  **Full history.** Auto-refresh, cost estimates and share cards.

<details>
<summary><strong>Install Waifu with your agent</strong>  Copy prompt</summary>

```text
Install and start Waifu Usage v2.01
on this computer using the official ZIP.
https://github.com/Sylva1027/waifu-usage/releases/download/waifu-v2.01/2.01-waifu.zip

1. Check node -v. Use Node.js >=26.13.0 and <27.
   If needed, install it from
   https://nodejs.org/dist/latest-v26.x/
2. Extract the ZIP to a new permanent folder.
   Check package.json. Stop unless the name is
   waifu-usage and the version is 2.0.1.
   No npm install or build is needed.
3. If upgrading, follow the guide below to stop
   the old instance and back up all data,
   including any external history. Keep the old
   installation. Reuse the existing data folder
   and launch options.
   https://github.com/Sylva1027/waifu-usage/blob/main/docs/15-delivery-upgrade.en.md
4. From the new folder, run
   node src/cli.js dashboard
   Open the URL it returns and confirm that
   the dashboard says Waifu Usage.
5. Give me the installation folder, dashboard
   URL and stop command.
```

</details>

![Agent Usage (Lite)](docs/images/readme/lite-header.webp)

[**Download Lite v2 ZIP**](https://github.com/Sylva1027/waifu-usage/releases/download/v2/2.0-lite.zip)  **Last 92 days**, including today. Refresh manually. Explore by week or day.

<details>
<summary><strong>Install Lite with your agent</strong>  Copy prompt</summary>

```text
Install and start Agent Usage v2 (Lite)
on this computer using the official ZIP.
https://github.com/Sylva1027/waifu-usage/releases/download/v2/2.0-lite.zip

1. Check node -v. Use Node.js >=26.13.0 and <27.
   If needed, install it from
   https://nodejs.org/dist/latest-v26.x/
2. Extract the ZIP to a new permanent folder.
   Check package.json. Stop unless the name is
   agent-usage and the version is 2.0.0.
   No npm install or build is needed.
3. If upgrading, follow the guide below to stop
   the old instance and back up all data,
   including any external history. Keep the old
   installation. Reuse the existing data folder
   and launch options.
   https://github.com/Sylva1027/waifu-usage/blob/main/docs/15-delivery-upgrade.en.md
4. From the new folder, run
   node src/cli.js dashboard
   Open the URL it returns and confirm that
   the dashboard says Agent Usage.
5. Give me the installation folder, dashboard
   URL and stop command.
```

</details>

<details>
<summary><strong>Install manually</strong>  Requires Node.js 26</summary>

Use [Node.js 26](https://nodejs.org/dist/latest-v26.x/) (26.13.0 or later in the 26.x series). If you’re upgrading, [stop the old instance and back up your data](docs/15-delivery-upgrade.en.md) first. Extract the ZIP and run this command from the extracted folder. You can skip `npm install` and the build step.

```sh
node src/cli.js dashboard
```

When the dashboard opens, select the folders you want to track under **Data Sources** and click **Import**.

To stop the background service, run this command from the same folder.

```sh
node src/cli.js stop
```

If you started the service with `--state-file`, pass the same path when you stop it.

</details>

[First import](docs/01-getting-started.en.md#import-sources) · [Upgrades and switching](docs/15-delivery-upgrade.en.md) · [Backups](docs/history-retention.en.md) · [Releases](https://github.com/Sylva1027/waifu-usage/releases)

## Why did usage spike on Wednesday?

Both editions show **42.36M tokens** for the same sample week. Wednesday alone reached **14.76M**, more than the previous week’s **14.42M**.

In **Lite**, select **All**, open the week and hover over the tallest bar. One model, `gpt-5.4`, accounted for **10.33M tokens**, or 70% of the day’s total.

[![Lite shows 14.76M tokens on December 9, including 10.33M for gpt-5.4](docs/images/readme/chart-en.webp)](docs/images/readme/chart-en.webp)

<details>
<summary>See 92 days of weekly usage and compare repositories in Lite</summary>

Click a model name on the right to isolate its usage. Press `Esc` to bring the other models back. You can search, sort and expand rows in both the model and repository tables.

[![Agent Usage v2 with weekly totals and comparisons by model and repository](docs/images/readme/weeks-en.webp)](docs/images/readme/weeks-en.webp)

</details>

## How much did that spike cost?

In **Waifu**, select Wednesday and `gpt-5.4`, then choose **Cost** to see the estimated API cost. Open **Rates** to check the [model prices](docs/11-pricing.en.md).

[![Waifu v2 showing cost by model with December 9 and gpt-5.4 selected in the light ChatGPT theme](docs/images/readme/cost-en.webp)](docs/images/readme/cost-en.webp)

<details>
<summary>See the full Waifu dashboard</summary>

Waifu checks for new records every minute by default. You can pause **Auto Refresh** while you compare models and repos.

[![Waifu v2 shows 42.36M tokens for the week, usage pace, models and repositories](docs/images/readme/waifu-en.webp)](docs/images/readme/waifu-en.webp)

</details>

## Share your week

The portrait card shows Wednesday’s spike. The landscape card breaks down the total, including **35.81M tokens** read from cache. Each layout remembers which metrics you picked.

<p align="center">
<a href="docs/images/readme/portrait-en.webp"><img width="35%" src="docs/images/readme/portrait-en.webp" alt="Portrait card showing daily usage and the December 9 peak"></a>
<a href="docs/images/readme/landscape-en.webp"><img width="62.2%" src="docs/images/readme/landscape-en.webp" alt="Landscape card showing token composition, model shares and cache hit rate"></a>
</p>

<details>
<summary>See achievement badges and a share card</summary>

Waifu tracks [42 achievements](docs/achievements.en.md). Pick a badge you’ve earned to make a card with the date and milestone. This separate example shows the silver **Token Expedition** badge.

<p align="center">
<a href="docs/images/readme/medals-en.webp"><img width="62.7%" src="docs/images/readme/medals-en.webp" alt="Silver Token Expedition badge selected in Achievements"></a>
<a href="docs/images/readme/achievement-en.webp"><img width="34.2%" src="docs/images/readme/achievement-en.webp" alt="Token Expedition share card in the light ChatGPT theme"></a>
</p>

Choose a [character skin](docs/13-skins.en.md) for both usage and achievement cards.

</details>

## Supported tools

Both editions read local records from these nine tools and can import [project usage logs](docs/10-data-sources.en.md). For Codex, you can also check the 5-hour and 7-day quota windows.

[Codex](docs/data-sources/codex.en.md) · [Claude Code](docs/data-sources/claude-code.en.md) · [OpenCode](docs/data-sources/opencode.en.md) · [ZCode](docs/data-sources/zcode.en.md) · [DSH](docs/data-sources/dsh.en.md) · [WorkBuddy](docs/data-sources/workbuddy.en.md) · [Hermes](docs/data-sources/hermes.en.md) · [Oh My Pi](docs/data-sources/omp.en.md) · [Antigravity (AGY)](docs/10-data-sources.en.md#antigravity)

<details>
<summary>Which records count?</summary>

Only the sources you select count toward your totals. Both editions exclude WorkBuddy Auto records and can find Antigravity Desktop, IDE and CLI folders automatically. See [how records are counted](docs/10-data-sources.en.md).

</details>

[Getting started](docs/01-getting-started.en.md) · [Dashboard](docs/12-dashboard.en.md) · [Data sources](docs/10-data-sources.en.md) · [Development](docs/03-development.en.md) · [All docs](docs/00-index.en.md)

---

Independently maintained by [Sylva1027](https://github.com/Sylva1027). This project started from [Codex Usage by wudonghao](https://github.com/DhWU-coder/codex-usage). Thanks to the original author and contributors. Some character artwork comes from [ZipZipPipe](https://space.bilibili.com/4168597). [Asset credits](CREDITS.md) · [MIT license for code](LICENSE)
