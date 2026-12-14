# Using the dashboard

[简体中文](12-dashboard.md) · English

Waifu v1.5 and Lite v2 both support source management, date ranges, Codex quotas, usage trends, model and repository details, and Chinese and English interfaces. Waifu also offers costs, records, themes, characters, sharing, and achievements. Lite’s dark dashboard shows six usage metrics and refreshes on demand.

## Time ranges and quotas

Today, Week, Month, All, and custom dates use the **server machine's local timezone**, even if the browser is elsewhere. Week is a calendar week. Last Month covers the full previous calendar month.

In Lite, All covers the selected sources over the last **92 calendar days**, including today. Even at month-end, Last Month can still be compared with the entire preceding month. Last 7 days and Last 30 days in More include today and cover all selected sources. Waifu and imported history views keep This Year and Last Year.

Select a start and then an end in the date control. Reverse selection, clearing, and `Escape` are supported. Longer ranges automatically combine time buckets; hover details show the dates actually covered.

When Lite groups All by week, click a weekly bar or select one with the arrow keys and press `Enter` to see daily usage. The first and last weeks only include dates covered by the chart. Select All to return. If part of a custom range expires, the date control shows the remaining dates. Hover over it to see your original selection. If the entire range has expired, select View all usage.

Select at least one supported Codex source to use `5h` and `7d` for the current five-hour and weekly quota windows. Last 5h and Last 7d show the previous quota cycles. The boundaries come from quota records. A window is unavailable if those records cannot establish its start and end.

Quota ranges include eligible Codex subscription usage and exclude explicit API and external sources and identifiable paid credits top-ups. Free `codex-auto-review` usage remains included. When historical authentication/routing evidence is missing, known models provide a fallback estimate. Ordinary date ranges retain all selected sources. Raw Codex quota percentages are not recalculated from the filtered tokens.

Quota ranges show comparison with the previous cycle, relative usage pace, and previous-cycle tokens. An unavailable baseline shows `—`; confirmed zero usage shows `0`.

<details>
<summary>Optional account quota boundary recovery</summary>

By default only local quota records are read. To fill missing or expired boundaries, set `recoveryEnabled: true` in the quota configuration to read account quota through the official Codex app-server. Waifu uses `~/.codex-usage/codex-quota.json` and Lite uses `~/.codex-usage/agent/codex-quota.json`. Recovery skips valid boundaries, frozen snapshots, and imported data. Failures retry no sooner than five minutes later. Credentials are managed by the official client, and local usage is not uploaded.

</details>

## Usage, trends, and details

Input, output, cache, and reasoning follow the [shared accounting rules](10-data-sources.en.md#token-details). Missing details are displayed separately from zeroes.

The time chart groups usage by source or model. With one active source and multiple models, Waifu starts in model view. The list on the right doubles as the legend. Hover over a row to highlight a series or click to isolate it. Click again to restore the other series.

**Trace a spike to its cost.** Open Pace. For Today, compare the current curve with yesterday or the past seven days at the same time. Choose **Peak interval** to jump to the largest increase or use the pointer or arrow keys to select another interval. The line shows cumulative usage. The reading below shows only tokens added in the selected interval. Press `Enter` or choose **Explore models**. Select a model in the interval list and switch to Cost to see its amount and share. Rates opens the corresponding pricing entry. Closing it preserves the selected interval. Currency conversion uses the selected rate. A missing rate is distinct from a zero rate.

You can also click a column directly. With the chart focused, use the arrow keys to move, `Home` and `End` to jump to either end, and `Enter` or Space to select an interval. Clear either selection beside the title. Waifu shows a breakdown for a single active interval and keeps the timeline for quota windows.

Lite v2 groups usage by model by default. The list on the right shows each item’s usage and share. Hover over an item to highlight it, or click it to see its trend in isolation. Press `Esc` to restore the full view. If only one interval in an ordinary date range has usage, the chart shows its breakdown.

Search the model and repository tables or expand a cell for details. Click a period heading to change the sort direction or restore the default order. The repository table always lists Git repositories before ordinary directories.

Choosing Today, Week, Month or All sorts both tables by usage for that period, highest first. For example, choose Month to see your most-used model this month at the top. Other ranges rank by usage today, breaking ties by usage this week, this month and then across all time. A manual sort stays in effect for that table until you restore the default.

Waifu uses the same abbreviations on the dashboard and in share cards. Counts under 1,000 appear as integers. Larger counts use a suffix and two decimal places. The interval tooltip retains exact token counts.

In Lite v2, chart tooltips and tables show counts below 1,000 as integers. Counts of 1,000 or more use `K`, `M`, `B` or `T`, rounded to two decimal places. For example, 1,763,714,901 tokens appear as `1.76B`.

Waifu highlights record values on the dashboard metric cards. Hover over a card or use its accessible description to read the record period and comparison.

In the Waifu footer, click the settings icon next to **Data Sources** to view full paths and choose which sources to include. Choose **Only** to isolate one source or **Include all** to restore the full selection. Changes take effect immediately. Excluding all available Codex sources while viewing a quota window returns the dashboard to Today.

Choose which directories to include in source management. In Lite v2, the Scanned Directories section at the bottom of the dashboard lists included directories first, followed by excluded ones. Each group is sorted by total token usage across the retained 92 days, highest first. Changing the date range preserves this order.

Ordinary ranges group by tool. Quota ranges retain detailed Codex channels. See [sources and channels](10-data-sources.en.md#channel-grouping). Waifu’s pricing dialog lists all previously used models by provider. See [pricing](11-pricing.en.md).

## Auto-refresh and pause

By default Waifu checks sources every 60 seconds, syncing and updating the dashboard when changes appear. Pausing auto-refresh freezes the usage snapshot; changing ranges continues to query that snapshot. Resume to follow live usage again.

Lite v2 uses manual refresh. On first launch, select **Load usage** to sync confirmed sources or **Data Sources** to import a directory. After that, click Refresh to check sources and sync new records. Opening the dashboard, changing ranges, and filtering sources read the last synced index. At midnight on the server, visible dashboards update the date range once. Background tabs catch up when visible again. This daily update leaves the logs and the last check time untouched.

The last check time shows when the dashboard last confirmed that the data was current. Filtering sources or querying a frozen snapshot leaves that time unchanged. If a refresh fails, open the error details, then select Back or press `Escape` to close them. With auto-refresh enabled, the dashboard retries on a later cycle.

Waifu updates prices independently of usage refresh. Save and recalculate to apply pricing drafts. The new achievement notice appears beside the refresh button. See [achievements](achievements.en.md).

## Language and characters

Waifu starts in your browser’s language. Use the “文 A” button to switch between Chinese and English. Your browser remembers your choice.

Waifu offers light and dark themes. Use the clothing icon to choose one of eight skins or simple mode. Choose whether to include the character when you preview a usage card. The browser saves the selected skin and the character toggle. Lite is fixed dark and retains Waifu preferences for a later return. Theme transitions respect the system reduced-motion setting. See [character skins](13-skins.en.md).

## Share images in Waifu

Use the share button to create a **3:4 portrait** or **4:3 landscape** PNG for the selected range. Select metrics, charts, and model display, then copy or save it. The first preview opens in portrait, and each orientation remembers its metrics. On desktop, the preview stays on the left and the controls stay on the right. **Show character** keeps the skin’s palette and background when you hide the artwork. Achievement cards always feature the medal.

Twelve time ranges are supported, and metrics are offered according to available data. Comparison metrics are hidden without a previous period; inapplicable daily average, active days, and daily peak metrics are hidden for single-day and 5h ranges. “Show cost” initially defaults off and is remembered thereafter. Changing metrics redraws the fixed data without rescanning sources.

<img src="images/share-card-deepseek-light-en.png" alt="Waifu portrait share card, DeepSeek light skin, sample data" width="360" />

History backup and transfer use the [CLI history tools](history-retention.en.md) and are separate from share images.
