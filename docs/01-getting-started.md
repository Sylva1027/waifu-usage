# 开始使用

简体中文 · [English](01-getting-started.en.md)

两个版本均提供 ZIP 运行包，覆盖 Windows x64、Ubuntu 24.04 x64 和 macOS 15（Apple Silicon）。

- **[Waifu Usage v2.01（完整版）](https://github.com/Sylva1027/waifu-usage/releases/download/waifu-v2.01/2.01-waifu.zip)** · 用量、趋势、费用估算、深浅主题、角色皮肤、分享和成就。
- **[Agent Usage v2（轻量版）](https://github.com/Sylva1027/waifu-usage/releases/download/v2/2.0-lite.zip)** · 近 92 天用量、按周查看每日明细、模型与仓库对比、额度窗口和历史导出。

[Waifu v2.01 发布记录](https://github.com/Sylva1027/waifu-usage/releases/tag/waifu-v2.01) · [Lite v2 发布记录](https://github.com/Sylva1027/waifu-usage/releases/tag/v2)

## 安装与启动

1. 安装 [Node.js 26](https://nodejs.org/dist/latest-v26.x/)（26.13.0 或更高的 26.x）。
2. 将所选运行包解压到固定目录；已有安装先按[升级说明](15-delivery-upgrade.md)备份。
3. 在解压后的包根目录打开终端。两版运行包均直接运行下列命令，无需 `npm install` 或编译。

```sh
node src/cli.js dashboard
```

`dashboard` 在后台启动服务并用浏览器打开实际访问地址。首次默认尝试 3765，端口占用时尝试 3766–3770。下次启动优先尝试上次成功使用的备用端口。通过 `--port` 或 `PORT` 指定端口时，服务使用指定值。

用 `node src/cli.js stop` 停止后台服务。启动时若指定了 `--state-file`，停止时也传入同一路径。

亦可用 `node src/cli.js run` 在前台运行，打开终端打印的地址，按 `Ctrl+C` 停止。

## Windows 桌面快捷方式

在固定安装目录打开 PowerShell 7（`pwsh`）。两版运行包的 `$entryFile` 都是 `src/cli.js`，使用 Lite 源码时改为 `src/cli-lite.js`。为 Lite 创建快捷方式时，将 `$shortcutName` 改为 `Agent Usage.lnk`。

```powershell
$entryFile = 'src/cli.js'
$shortcutName = 'Waifu Usage.lnk'
$appDir = (Resolve-Path -LiteralPath .).ProviderPath
$cliEntry = (Resolve-Path -LiteralPath (Join-Path $appDir $entryFile) -ErrorAction Stop).ProviderPath
$nodePath = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Path
$desktop = [Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory)
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut((Join-Path $desktop $shortcutName))
$shortcut.TargetPath = $nodePath
$shortcut.Arguments = '"{0}" dashboard' -f $cliEntry
$shortcut.WorkingDirectory = $appDir
$shortcut.Save()
```

双击桌面快捷方式打开看板。移动安装目录后，从新目录重新创建快捷方式。

## 首次导入

首次使用 Lite v2 时，点击「数据来源」。在已有看板中，点击「扫描目录」旁的「编辑」。勾选扫描到的来源，点击「导入」。未找到时，使用「添加其他位置」选择工具的数据目录。请选择目录，不能选择单个日志或数据库文件。

导入依次读取记录、建立统计、校验并更新看板。关闭弹窗不会取消导入，刷新页面可以继续查看进度。完成后选择今日、本周、本月或其他日期范围；两版日期均按服务机器的本地时区解释。

网页只统计已确认的来源。Waifu 默认每 60 秒检查新记录。Lite v2 在导入后显示用量，之后点击刷新按钮同步新记录。具体目录见[数据来源](10-data-sources.md)，刷新方式见[看板使用](12-dashboard.md#自动刷新与暂停)。

## 数据保存与版本切换

默认数据目录为 `~/.codex-usage/`，其中 `~` 表示当前用户主目录。关闭网页或更新程序文件不会清空用量。

Lite v2 首次启动时，会从已有的共享索引复制最近 92 天的用量，保留 Waifu 的长期历史。此后 Lite 在 `~/.codex-usage/agent/` 下独立管理用量、来源清单和额度配置。切换前先停止当前实例，再启动另一版，详见[升级说明](15-delivery-upgrade.md#切换-waifu-与-lite)。

长期保留或换电脑时，使用[备份与转移](history-retention.md)。Waifu 成就档案需要一并保留，详见[成就说明](achievements.md)。

## 从源码运行

源码默认入口为 Waifu，Lite 使用独立入口：

```sh
node src/cli.js dashboard
node src/cli-lite.js dashboard --port 3766 --home-dir ./output/lite-home --state-file ./output/lite-services.json
```

第二条命令使用独立的数据目录与服务注册文件，适合与默认实例并行开发。用 `node src/cli-lite.js stop --state-file ./output/lite-services.json` 停止这个实例。 [开发指南](03-development.md)
