#Requires -Version 7.0
<#
.SYNOPSIS
Export and verify the six-part Blender study in a named draft directory.
#>
param(
    [string]$Blend,
    [ValidatePattern('^[a-z][a-z0-9-]{0,31}$')][string]$Run='draft'
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Use-Lab.ps1')
$base = $env:MOTION_OUT
if (-not $Blend) {$Blend = Join-Path $env:MOTION_AUTHOR 'props/Atelier-30.blend'}
$source = (Resolve-Path -LiteralPath $Blend).Path
if ($source -notlike '*.blend') {throw "请指定 Blender 的 .blend 副本"}
$target = Join-Path $base "edits/$Run"
$null = [IO.Directory]::CreateDirectory($target)
$actual = & node.exe -e 'process.stdout.write(require("node:fs").realpathSync.native(process.argv[1]))' $target
if ($LASTEXITCODE -ne 0 -or $actual -notlike 'E:\*') {throw "未确认 E 盘位置 $target"}
try {
    $env:MOTION_OUT=$target
    if (-not (Test-Path -LiteralPath "$env:MOTION_AUTHOR/props/design.json")) {Invoke-MotionNode kit-build}
    $options = @('-b','--factory-startup','--disable-autoexec','--python-exit-code','1','-t','3','-P',"$MotionLab/kit_blend.py",'--','export',$source)
    Invoke-MotionCommand $env:BLENDER @options
    foreach ($test in 'kit-test','kit-contact','binding-check') {Invoke-MotionNode $test}
    if ((Test-Path -LiteralPath "$base/kit-results.json") -and (Get-Content "$base/kit-results.json" -Raw | ConvertFrom-Json).parts.fan.surfaceHash) {
        Invoke-MotionNode author-budget $base
    } else {Invoke-MotionNode author-budget}
    "$target/other/author.json"
} finally {
    $env:MOTION_OUT=$base
}
