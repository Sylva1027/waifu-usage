# 开始使用

简体中文 · [English](01-getting-started.en.md)

Waifu Usage 的 ZIP 运行包支持 Windows x64、Ubuntu 24.04 x64 和 macOS 15（Apple Silicon）。

- **[Waifu Usage v2.01](https://github.com/Sylva1027/waifu-usage/releases/download/waifu-v2.01/2.01-waifu.zip)** · 用量、趋势、费用估算、深浅主题、角色皮肤、分享和成就。

[Waifu v2.01 发布记录](https://github.com/Sylva1027/waifu-usage/releases/tag/waifu-v2.01)

## 安装与启动

1. 安装 [Node.js 26](https://nodejs.org/dist/latest-v26.x/)（26.13.0 或更高的 26.x）。
2. 将运行包解压到固定目录；已有安装先按[升级说明](15-delivery-upgrade.md)备份。
3. 在解压目录打开终端，直接运行以下命令，无需安装依赖或编译。

```sh
node src/cli.js dashboard
```

`dashboard` 启动后台服务并在浏览器中打开实际地址。已发布的 v2.01 优先使用 3765，占用时尝试 3766–3770。开发版优先使用 3765，备用端口为 3767 至 3775 的奇数端口。下次启动会优先尝试上次用过的端口。显式指定的 `--port` 或 `PORT` 优先。

用 `node src/cli.js stop` 停止后台服务。启动时若指定了 `--state-file`，停止时也传入同一路径。

亦可用 `node src/cli.js run` 在前台运行，打开终端打印的地址，按 `Ctrl+C` 停止。

## Windows 桌面快捷方式

在安装目录打开 PowerShell 7（`pwsh`）。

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

首次使用时，点击「数据来源」。在已有看板中，点击「扫描目录」旁的「编辑」。勾选扫描到的来源，点击「导入」。未找到时，使用「添加其他位置」选择工具的数据目录。请选择目录，不能选择单个日志或数据库文件。

导入依次读取记录、建立统计、校验并更新看板。关闭弹窗不会取消导入，刷新页面可以继续查看进度。完成后选择今日、本周、本月或其他日期范围。日期按服务机器的本地时区解释。

网页只统计已确认的来源。Waifu 默认每 60 秒检查新记录。具体目录见[数据来源](10-data-sources.md)，刷新方式见[看板使用](12-dashboard.md#自动刷新与暂停)。

## 数据位置

已发布的 v2.01 使用 `~/.codex-usage/`，当前源码使用 `~/.waifu-usage/`。`~` 表示运行服务的账号主目录。

在同一账号下首次运行当前源码前，先停止 v2.01 并[备份数据](15-delivery-upgrade.md)。程序会复制旧目录中的用量和配置并保留原文件。

长期保留或换电脑时，使用[备份与转移](history-retention.md)。Waifu 成就档案需要一并保留，详见[成就说明](achievements.md)。

## 从源码运行

开发时可指定独立的主目录。启动和停止都使用同一路径。

```sh
node src/cli.js dashboard --home-dir ./output/dev-home
node src/cli.js stop --home-dir ./output/dev-home
```

安装工具链、测试和打包见[开发指南](03-development.md)。
