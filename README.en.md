# Waifu Usage · Agent Usage

[简体中文](README.md) · English

Track usage from Codex, Claude Code, OpenCode and other AI coding tools on your computer. See where tokens go by model, repository and time, check cache hit rates and follow Codex quota windows. Sylva1027 independently maintains both editions in English and Chinese.

## Download

| ZIP | History and refresh | Highlights |
| --- | --- | --- |
| [**Waifu Usage v2**](https://github.com/Sylva1027/waifu-usage/releases/download/waifu-v2/2.0-waifu.zip) (full) | Long-term history, automatic refresh with pause | Cost estimates, historical trends, skins, sharing and achievements |
| [**Agent Usage v2**](https://github.com/Sylva1027/waifu-usage/releases/download/v2/2.0-lite.zip) (Lite) | Rolling 92-day history, manual refresh | Dark dashboard, weekly and daily views, model and repository comparisons |

[Waifu v2 release notes](https://github.com/Sylva1027/waifu-usage/releases/tag/waifu-v2) · [Lite v2 release notes](https://github.com/Sylva1027/waifu-usage/releases/tag/v2) · [All releases](https://github.com/Sylva1027/waifu-usage/releases) · [Upgrading and switching editions](docs/15-delivery-upgrade.en.md)

## Let your agent install it

Expand the edition you want and copy its instructions into your agent.

<details>
<summary>Install Waifu Usage v2 (full)</summary>

```text
Install and start Waifu Usage v2 (full) on my computer. I have chosen this edition. Use this official ZIP.
https://github.com/Sylva1027/waifu-usage/releases/download/waifu-v2/2.0-waifu.zip

1. Check node -v. Use Node.js >=26.13.0 and <27. If needed, install it from https://nodejs.org/dist/latest-v26.x/.
2. Extract it into a new permanent folder. Verify that package.json identifies waifu-usage 2.0.0. No npm install or build is needed.
3. For an upgrade, follow the guide to stop the old instance and back up its data first. Reuse the data location and launch options.
   https://github.com/Sylva1027/waifu-usage/blob/main/docs/15-delivery-upgrade.en.md
4. Run node src/cli.js dashboard in the new folder. Open the URL it reports and verify that the page shows Waifu Usage.
5. Tell me the installation folder, dashboard URL and stop command.
```

</details>

<details>
<summary>Install Agent Usage v2 (Lite)</summary>

```text
Install and start Agent Usage v2 (Lite) on my computer. I have chosen this edition. Use this official ZIP.
https://github.com/Sylva1027/waifu-usage/releases/download/v2/2.0-lite.zip

1. Check node -v. Use Node.js >=26.13.0 and <27. If needed, install it from https://nodejs.org/dist/latest-v26.x/.
2. Extract it into a new permanent folder. Verify that package.json identifies agent-usage 2.0.0. No npm install or build is needed.
3. For an upgrade, follow the guide to stop the old instance and back up its data first. Reuse the data location and launch options.
   https://github.com/Sylva1027/waifu-usage/blob/main/docs/15-delivery-upgrade.en.md
4. Run node src/cli.js dashboard in the new folder. Open the URL it reports and verify that the page shows Agent Usage.
5. Tell me the installation folder, dashboard URL and stop command.
```

</details>

### Manual installation

Install [Node.js 26](https://nodejs.org/dist/latest-v26.x/) (26.13.0 or later in the 26.x series). Extract the ZIP and run the following command from its root folder. Both ZIPs run without installing npm packages or compiling.

```bash
node src/cli.js dashboard
```

When the browser opens, scan and import your logs in the source manager. Run `node src/cli.js stop` to stop the background service. See [Getting started](docs/01-getting-started.en.md).

## Waifu Usage v2

![Waifu Usage v2 dashboard with sample usage by source, model and repository](docs/images/waifu-v2-en.png)

- **Trace a usage spike.** Select the busiest interval on the pace chart, see which models were active, then switch to costs and check their rates.
- **Long-term trends and costs.** Compare today with yesterday’s average, the seven-day average and the 30-day distribution at the same time of day. Estimate costs in USD or CNY and update model prices and exchange rates.
- **Skins and sharing.** Choose from eight skins with light and dark palettes and dashboard scenes. Share usage as a 3:4 portrait or 4:3 landscape card.
- **Achievements and records.** Track [42 achievements](docs/achievements.en.md), collect badges and revisit milestones and usage records.
- **Automatic refresh.** Check for changes automatically or pause and explore different date ranges against a single snapshot.

<details>
<summary>Waifu dashboard screenshots</summary>

![Character skins and themes](docs/images/skin-picker-en.png)
![Landscape share card preview](docs/images/share-v2-en.png)

</details>

<details>
<summary>Achievement share card previews</summary>

<p align="center">
  <a href="docs/images/achievement-share-deepseek-light.png"><img src="docs/images/achievement-share-deepseek-light.png" width="48%" alt="DeepSeek light achievement share card in Chinese"></a>
  <a href="docs/images/achievement-share-claude-dark-en.png"><img src="docs/images/achievement-share-claude-dark-en.png" width="48%" alt="Claude dark achievement share card in English"></a>
</p>

</details>

## Agent Usage v2 · Lite

![Agent Usage v2 showing 92 days of sample usage by week, model and repository](docs/images/agent-usage-v2-en.png)

- **Explore a week in detail.** In All, click a weekly bar to see daily usage. You can also select a week with the arrow keys and press `Enter`.
- **Follow a model or source.** Hover over a legend entry to preview it, click to focus and rescale the chart, and press `Esc` to reset. Search, sort and expand the model and repository tables independently.
- **Choose when to sync.** Opening the dashboard or switching dates reads the local index. Click refresh to pick up new records from imported sources.
- **Keep the last 92 days in a separate database.** Today counts as one day. On first upgrade, Lite copies the relevant history and keeps the old database intact. [Export records](docs/history-retention.en.md) before they expire if you need them longer.

## AI coding tools supported by both editions

<p>
  <a href="docs/data-sources/codex.en.md"><img src="docs/images/harnesses/codex.png" width="20" height="20" align="absmiddle" alt="">&nbsp;Codex</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="docs/data-sources/claude-code.en.md"><img src="docs/images/harnesses/claude-code.png" width="20" height="20" align="absmiddle" alt="">&nbsp;Claude&nbsp;Code</a><br>
  <a href="docs/data-sources/opencode.en.md"><img src="docs/images/harnesses/opencode.png" width="20" height="20" align="absmiddle" alt="">&nbsp;OpenCode</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="docs/data-sources/zcode.en.md"><img src="docs/images/harnesses/zcode.png" width="20" height="20" align="absmiddle" alt="">&nbsp;ZCode</a><br>
  <a href="docs/data-sources/dsh.en.md"><img src="docs/images/harnesses/dsh.svg" width="20" height="20" align="absmiddle" alt="">&nbsp;DSH</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="docs/data-sources/workbuddy.en.md"><img src="docs/images/harnesses/workbuddy.svg" width="20" height="20" align="absmiddle" alt="">&nbsp;WorkBuddy</a><br>
  <a href="docs/data-sources/hermes.en.md"><img src="docs/images/harnesses/hermes.png" width="20" height="20" align="absmiddle" alt="">&nbsp;Hermes</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="docs/data-sources/omp.en.md"><img src="docs/images/harnesses/omp.png" width="20" height="20" align="absmiddle" alt="">&nbsp;Oh&nbsp;My&nbsp;Pi</a><br>
  <a href="docs/10-data-sources.en.md#antigravity"><img src="docs/images/harnesses/agy.svg" width="20" height="20" align="absmiddle" alt="">&nbsp;AGY</a>
</p>

## Documentation

[Getting started](docs/01-getting-started.en.md) · [Data sources](docs/10-data-sources.en.md) · [Backup and transfer](docs/history-retention.en.md) · [Upgrading](docs/15-delivery-upgrade.en.md) · [Development](docs/03-development.en.md) · [Documentation index](docs/00-index.en.md)

## Credits and license

This project began with [Codex Usage](https://github.com/DhWU-coder/codex-usage) and has since been independently developed around support for multiple agents, usage architecture, history retention, and personalization. Thank you to the original author for the foundation.

Some character artwork is by [ZipZipPipe](https://space.bilibili.com/4168597). Thank you for the artwork. See [CREDITS.md](CREDITS.md) for project origins, contributions, and artwork credits.

The project code is licensed under the [MIT License](LICENSE), retaining copyright notices for the original author and this project's contributions.
