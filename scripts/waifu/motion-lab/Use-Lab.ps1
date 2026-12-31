#Requires -Version 7.0
# Dot source this file in PowerShell 7. All changes are process local.
$MotionLab = $PSScriptRoot
$MotionRoot = (Resolve-Path -LiteralPath (Join-Path $MotionLab '../../..')).Path
$storage = Join-Path $MotionRoot 'authoring/Use-ProjectStorage.ps1'
if (-not (Test-Path -LiteralPath $storage)) {throw "未找到项目存储脚本 $storage"}
. $storage
if (-not $env:WAIFU_T1) {
    $base = Join-Path (Split-Path -Parent $MotionRoot) 'codex-usage-data/visualizations/2026/12/21'
    $matchesT1 = @(Get-Item -Path (Join-Path $base '*/waifu-t1') -ErrorAction SilentlyContinue)
    if ($matchesT1.Count -eq 1) { $env:WAIFU_T1 = $matchesT1[0].FullName }
}
$env:WAIFU_LAB_ROOT = $MotionLab
$env:MOTION_OUT = Join-Path $env:WAIFU_OUTPUT_ROOT 'motion30'
$env:MOTION_AUTHOR = Join-Path $env:WAIFU_ART_ROOT 'motion30'
foreach ($dir in $env:MOTION_OUT, $env:MOTION_AUTHOR) {
    $null = [IO.Directory]::CreateDirectory($dir)
    $actual = & node.exe -e 'process.stdout.write(require("node:fs").realpathSync.native(process.argv[1]))' $dir
    if ($LASTEXITCODE -ne 0 -or $actual -notlike 'E:\*') {throw "未确认 E 盘输出位置 $dir"}
}
$env:PYTHONDONTWRITEBYTECODE = '1'
$env:PYTHONUTF8 = '1'
$env:OPENBLAS_NUM_THREADS = '1'
$env:OMP_NUM_THREADS = '1'
$env:BLENDER_USER_RESOURCES = Join-Path $env:MOTION_OUT 'blender-local'
$env:BLENDER_USER_EXTENSIONS = Join-Path $env:BLENDER_USER_RESOURCES 'extensions'
$null = [IO.Directory]::CreateDirectory($env:BLENDER_USER_EXTENSIONS)
if (-not $env:BLENDER) {$env:BLENDER = Join-Path $MotionRoot 'output/glm-head/tools/blender-4.5.17-windows-x64/blender.exe'}
if ($env:MOTION_PYTHON) {$MotionPython = $env:MOTION_PYTHON} else {
    $MotionPython = Join-Path $HOME '.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe'
    if (-not (Test-Path -LiteralPath $MotionPython)) {$MotionPython = 'python.exe'}
}
function Invoke-MotionCommand {
    param([string]$Program, [Parameter(ValueFromRemainingArguments)][string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) {throw "命令运行失败 $Program $Arguments"}
}
function Invoke-MotionPython {
    $task = $args[0]
    $params = @($args | Select-Object -Skip 1)
    Invoke-MotionCommand $MotionPython (Join-Path $MotionLab "$task.py") @params
}
function Invoke-MotionNode {
    $task = $args[0]
    $params = @($args | Select-Object -Skip 1)
    Invoke-MotionCommand node.exe (Join-Path $MotionLab "$task.mjs") @params
}
