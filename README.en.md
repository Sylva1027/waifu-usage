# Waifu Usage

[简体中文](README.md) · English

Waifu Usage is a local AI coding usage dashboard independently maintained by Sylva1027. Bring usage from your AI coding tools into one place, see where your tokens go, follow usage trends, and make it your own with character skins, share cards, and achievements.

![Waifu Usage dashboards in Chinese and English](docs/images/dashboard-bilingual.png)

## Supported harnesses in Waifu v1.5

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

## Download

- [**Waifu Usage v1.5 (full)**](https://github.com/Sylva1027/waifu-usage/releases/download/v1.5/1.5-waifu.zip) · The full experience, including cost estimates, character skins, sharing, and achievements.
- [**Agent Usage v1.0a (Lite)**](https://github.com/Sylva1027/waifu-usage/releases/download/v1.0a/1.0a-lite.zip) · Focused usage tracking and trends in a simple dark interface, with history management.

[All releases](https://github.com/Sylva1027/waifu-usage/releases)

In the current source tree, **Agent Usage** keeps the last **92 days** including today in its own database. Click a weekly bar in All to see daily usage. Waifu keeps long-term history. See [upgrading](docs/15-delivery-upgrade.en.md#switch-between-waifu-and-lite) for the first migration and transfers between editions.

<details>
<summary>Let your agent install it</summary>

```text
Please install and start a usage dashboard from this repository:
https://github.com/Sylva1027/waifu-usage

1. Ask whether I want Waifu Usage (full) or Agent Usage (Lite).
   Use the ZIP link for that edition in the repository README's Download section.
2. Check that Node.js meets engines.node in package.json.
   If installation is needed, get Node.js 26 LTS from https://nodejs.org/dist/latest-v26.x/ and confirm it with node -v.
3. Put the program in a permanent folder. If an installation already exists,
   follow the repository's upgrade guide to preserve usage data, source settings,
   and achievement profiles before updating program files.
4. Run node src/cli.js dashboard from the installation folder.
   For Lite from source, run node src/cli-lite.js dashboard.
5. Open the dashboard and verify the selected edition. Tell me the installation folder, actual dashboard URL, and the command to stop the service.
```

</details>

### Manual installation

Install [Node.js 26 LTS](https://nodejs.org/dist/latest-v26.x/) (minimum 26.13.0), then download and extract your chosen edition. Open a terminal in the extracted folder and run the command below.

```bash
node src/cli.js dashboard
```

The command starts the service in the background and opens your browser. Use source management to scan and import your logs. The ZIP is ready to run without installing npm packages or compiling. Stop the service with `node src/cli.js stop`. [Getting started](docs/01-getting-started.en.md)

## Features

- **Usage at a glance.** Track input, output, reasoning, cached input, and cache hit rate. Search and explore details by model or repository to see where your tokens go.
- **Trends and quota windows.** Explore daily, weekly, monthly, or custom ranges and compare them with the previous period. Compare today's trend against yesterday's average, the 7-day average, and the 30-day distribution at the same time. See usage within the current and previous Codex 5-hour and weekly quota windows.
- **Cost estimates.** Estimate usage costs at model API rates in USD or CNY. Prices and exchange rates update automatically and can also be adjusted manually.
- **Characters and themes.** Choose from eight skins with light and dark palettes and dashboard scenes. You can show or hide characters on usage share cards. The interface supports English and Chinese.
- **Share cards.** Turn your usage into a 3:4 portrait or 4:3 landscape image. Pick the metrics and charts, then copy or save it with one click.
- **Achievement badges.** Mark your milestones with 42 achievements: follow your progress, collect badges, and look back at when you earned them. See the [achievement guide](docs/achievements.en.md).
- **Sources and history.** Scan local logs or import another directory, refresh automatically, or pause the current view. Back up, import, and restore history to keep your records over time and move them between machines.

<details>
<summary>Dashboard screenshots</summary>

![Cost estimate and model pricing settings](docs/images/pricing.png)
![Character skins and themes](docs/images/themes.png)
![Landscape share card preview](docs/images/share-landscape.png)
![Achievements and badges](docs/images/achievements.png)
![Data source management](docs/images/sources.png)

</details>

<details>
<summary>Achievement share card previews</summary>

<p align="center">
  <a href="docs/images/achievement-share-deepseek-light.png"><img src="docs/images/achievement-share-deepseek-light.png" width="48%" alt="DeepSeek light achievement share card in Chinese"></a>
  <a href="docs/images/achievement-share-claude-dark-en.png"><img src="docs/images/achievement-share-claude-dark-en.png" width="48%" alt="Claude dark achievement share card in English"></a>
</p>

</details>

## Documentation

[Getting started](docs/01-getting-started.en.md) · [Data sources](docs/10-data-sources.en.md) · [Backup and transfer](docs/history-retention.en.md) · [Upgrading](docs/15-delivery-upgrade.en.md) · [Development](docs/03-development.en.md) · [Documentation index](docs/00-index.en.md)

## Credits and license

This project began with [Codex Usage](https://github.com/DhWU-coder/codex-usage) and has since been independently developed around support for multiple agents, usage architecture, history retention, and personalization. Thank you to the original author for the foundation.

Some character artwork is by [ZipZipPipe](https://space.bilibili.com/4168597). Thank you for the artwork. See [CREDITS.md](CREDITS.md) for project origins, contributions, and artwork credits.

The project code is licensed under the [MIT License](LICENSE), retaining copyright notices for the original author and this project's contributions.
