#Requires -Version 7.0
<#
.SYNOPSIS
Rebuild and check a local copy. The default is a read-only check of the sources
plus isolated unit tests. -Target Gemini builds from the original Blender takes.
-Run redirects all generated results including the .blend mirror to a named
child of the laboratory outputs. Local source archives are never overwritten.
#>
param(
    [ValidateSet('Check','Source','Fit','Base','Extras','Repack','Pencil','InkCheck','Exposure','Gemini','Atelier','GLM','Direct','Review','All')]
    [string]$Target = 'Check',
    [ValidatePattern('^[a-z][a-z0-9-]{0,31}$')][string]$Run,
    [ValidateRange(1,8)][int]$Jobs = 4
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Use-Lab.ps1')
$direct = $Target -eq 'Direct'
if ($Target -eq 'Review' -and $Run) { throw 'Review 汇总现有研究资料，请勿指定单次构建名。' }
if ($direct -and -not $Run) { $Run = 'controls' }
if ($Run) {
    $env:MOTION_OUT = Join-Path $env:MOTION_OUT "rebuilds/$Run"
    $env:MOTION_AUTHOR = Join-Path $env:MOTION_AUTHOR "rebuilds/$Run"
    foreach ($dir in $env:MOTION_OUT,$env:MOTION_AUTHOR) {
        $null = [IO.Directory]::CreateDirectory($dir)
        $actual = & node.exe -e 'process.stdout.write(require("node:fs").realpathSync.native(process.argv[1]))' $dir
        if ($LASTEXITCODE -ne 0 -or $actual -notlike 'E:\*') {throw "未确认 E 盘位置 $dir"}
    }
}
$dst = $env:MOTION_OUT
if ($direct -and (Test-Path "$dst/raw-grain/face.bin")) {throw "请用独立的 -Run 名称，避免混入旧面部曲线"}
function Invoke-MotionChecks {
    Invoke-MotionCommand node.exe '--test' "$MotionLab/cadence.test.mjs" "$MotionLab/source.test.mjs" "$MotionLab/pencil.test.mjs"
    $census = Invoke-MotionNode baseline
    [void]($census | ConvertFrom-Json)
    Set-Content -LiteralPath "$dst/baseline.json" -Value $census -Encoding utf8NoBOM
}
function Invoke-TakeCapture([string[]]$Names) {
    $first = $Names.Count -eq 1 -and $Names[0] -eq 'all'
    $keys = $Names -join ','
    if (-not $first) { Invoke-MotionPython take archive_import $Jobs $keys }
    Invoke-MotionPython take inspect_nodes $Jobs $keys
    Invoke-MotionPython take rotation $Jobs $keys
    Invoke-MotionPython take rig_export $Jobs $keys fractional
    Invoke-MotionPython take graph $Jobs $keys
    Invoke-MotionPython take rig_export $Jobs $keys mid
    if ($first) {
        $corrections = foreach ($row in Get-ChildItem -LiteralPath "$dst/rotation" -Filter '*.json' -File) {
            if ($row.Name -like '*.sources.json') {continue}
            if ((Get-Content $row.FullName -Raw | ConvertFrom-Json).flips.Count -gt 0) { $row.BaseName }
        }
        if ($corrections) {
            foreach ($grid in 'fractional','mid') {
                Invoke-MotionPython take rig_export $Jobs ($corrections -join ',') $grid repair
            }
        }
        Invoke-MotionPython take rig_export $Jobs all quarters repair
        Invoke-MotionPython local
        $plan = 'fine-plan'
    } else {
        Invoke-MotionPython take rig_export $Jobs $keys quarters
        Invoke-MotionPython local @Names
        $plan = 'extra-plan'
    }
    $fine = (Get-Content "$dst/$plan.json" -Raw | ConvertFrom-Json -AsHashtable).Keys -join ','
    if ($fine) {
        if ($first) { Invoke-MotionPython take rig_export $Jobs $fine fine repair }
        else { Invoke-MotionPython take rig_export $Jobs $fine fine }
    }
}
function Invoke-MotionFit {
    if (-not $direct) {
        Invoke-MotionPython validate_rig
        Invoke-MotionPython lap
    }
    try {
        $env:OPENBLAS_NUM_THREADS = '5'
        Invoke-MotionPython tail
    } finally { $env:OPENBLAS_NUM_THREADS = '1' }
    if (-not $direct) {
        Invoke-MotionPython curves 9 4.5 lines-9
        Invoke-MotionPython witness
    }
}
function Invoke-Lowering([string]$Label, [string]$Src) {
    $suffix = if ($Label) {"-$Label"} else {''}
    $initial = "iris$suffix"
    $lattice = "jade$suffix"
    $final = "wax$suffix"
    Invoke-MotionPython rates "iris:${Src}:$initial"
    Invoke-MotionPython lattice "jade:${initial}:$lattice"
    Invoke-MotionNode verify-lattice $initial $lattice
    Invoke-MotionPython predict $lattice $final full
    Invoke-MotionNode verify-lattice $lattice $final
    if ($direct) {return}
    Invoke-MotionNode bundle $final 11
    if ($Label) { Invoke-MotionNode increment wax $final }
}
function Invoke-BasePack {
    # A change of reduction order can flip the sign of a matched mode pair.
    # Fix the thread count when comparing two installs byte for byte.
    try {
        $env:OPENBLAS_NUM_THREADS = '3'
        Invoke-MotionPython fiber 136 168
    } finally { $env:OPENBLAS_NUM_THREADS = '1' }
    Invoke-MotionPython build grain
    if (-not $direct) { Invoke-MotionPython build reference }
    Invoke-MotionPython retune mint
    if (-not $direct) { Invoke-MotionNode verify-static mint }
    Invoke-Lowering '' mint
    Invoke-MotionNode bundle-worker
}
function Invoke-ExtraPacks {
    if ($Target -ne 'Repack') { Invoke-TakeCapture @('curl','doze','pounce','climb','wedge','standtrack') }
    try {
        $env:OPENBLAS_NUM_THREADS = '4'
        Invoke-MotionPython archive_tail
    } finally { $env:OPENBLAS_NUM_THREADS = '1' }
    Invoke-MotionPython archive_build mint plus
    Invoke-MotionPython minute
    if (-not $direct) { Invoke-MotionPython novelty }
    foreach ($key in 'plus','minute') { Invoke-Lowering $key $key }
}
function Invoke-PencilPacks {
    Invoke-MotionPython take ink_source $Jobs all
    Invoke-MotionPython take ink_source $Jobs 'curl,doze,pounce,climb,wedge,standtrack'
    Invoke-MotionPython take ink_spiral 2 'land,air'
    foreach ($suffix in '','-plus','-minute') {
        $final = "opal$suffix"
        Invoke-MotionPython pencil "wax$suffix" $final
        Invoke-MotionNode bundle $final 11
        if ($suffix) { Invoke-MotionNode increment opal $final }
    }
}
function Test-PencilPaths {
    Invoke-MotionPython take ink_capture $Jobs all
    Invoke-MotionPython take ink_capture $Jobs 'curl,doze,pounce,climb,wedge,standtrack' extra
    foreach ($name in 'wax','opal') {Invoke-MotionNode ink-audit $name}
    Invoke-MotionNode ink-audit opal-plus curl doze pounce climb wedge standtrack
}
function Invoke-Atelier {
    Invoke-MotionNode kit-build
    $props = Join-Path $env:MOTION_AUTHOR 'props/Atelier-30.blend'
    $options = @('-b','--factory-startup','--disable-autoexec','--python-exit-code','1','-t','3','-P',"$MotionLab/kit_blend.py",'--')
    if (-not (Test-Path -LiteralPath $props)) { Invoke-MotionCommand $env:BLENDER @options build }
    Invoke-MotionCommand $env:BLENDER @options export
    foreach ($test in 'metrics','source-check','kit-test','kit-contact','binding-check','author-budget') { Invoke-MotionNode $test }
}
function Invoke-GlmPack {
    Invoke-MotionPython glm_source $Jobs
    Invoke-MotionPython glm_modes field3 $Jobs all 1.265
    Invoke-MotionPython glm_codec field3 ocean 1.12 1.25
    Invoke-MotionNode glm_size ocean 11
    Invoke-MotionNode glm_bundle ocean
    Invoke-MotionNode glm_check ocean
    Invoke-MotionPython glm_validate ocean $Jobs
    Invoke-MotionNode glm_pages ocean
}
Push-Location $MotionRoot
$previousDirect = $env:MOTION_CONTROLS
try {
    $env:MOTION_CONTROLS = if ($direct) {'1'} else {'0'}
    $start = [DateTime]::UtcNow
    Write-Output "Building $Target at $dst"
    if ($Target -in 'Check','Gemini','All') { Invoke-MotionChecks }
    if ($Target -in 'Source','Gemini','Direct','All') { Invoke-TakeCapture @('all') }
    if ($Target -in 'Fit','Gemini','Direct','All') { Invoke-MotionFit }
    if ($Target -in 'Base','Repack','Gemini','Direct','All') { Invoke-BasePack }
    if ($Target -in 'Extras','Repack','Gemini','Direct','All') { Invoke-ExtraPacks }
    if ($Target -in 'Pencil','Gemini','Direct','All') { Invoke-PencilPacks }
    if ($Target -in 'InkCheck','All') { Test-PencilPaths }
    if ($Target -in 'Exposure','All') { Invoke-MotionPython take rig_export $Jobs all exposure repair }
    if ($Target -in 'Atelier','Gemini','All') { Invoke-Atelier }
    if ($Target -in 'GLM','All') { Invoke-GlmPack }
    if ($Target -eq 'Review') {
        Invoke-MotionPython verify_results
        Invoke-MotionPython report --public
        Invoke-MotionPython research
        Invoke-MotionPython replay
    }
    Write-Output "Finished $Target in $([Math]::Round(([DateTime]::UtcNow - $start).TotalSeconds,1)) seconds"
} finally {
    $env:MOTION_CONTROLS = $previousDirect
    Pop-Location
}
