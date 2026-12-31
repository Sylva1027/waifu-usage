# Aggregate counters only. No command lines, window titles, browser contents or individual PIDs.
param([Parameter(Mandatory)][ValidatePattern('^[a-z0-9-]{1,24}$')][string]$Name,
      [ValidateRange(5,5000)][int]$Seconds=720)
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) {throw 'Use PowerShell 7'}
$root = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
if ([IO.Path]::GetPathRoot($root) -ne 'E:\') { throw 'E: required' }
Push-Location $root
try {
    . ./authoring/Use-ProjectStorage.ps1
    $dest = Join-Path $root "output/motion30/checks/$Name.csv"
    $writer = [System.IO.StreamWriter]::new($dest,$false,[Text.UTF8Encoding]::new($false))
    $writer.AutoFlush=$true
    $writer.WriteLine('ms,watts,util,mib,mhz,count,private,resident,cpu,wall')
    $timer = [System.Diagnostics.Stopwatch]::StartNew()
    $previous=@{}
    $counter=0.0
    $cores = [Environment]::ProcessorCount
    $gpu = (Get-Command nvidia-smi -CommandType Application).Source
    Write-Output "Sampling $Seconds seconds, logical processors $cores"
    for($i=0; $i -lt $Seconds; $i++) {
        $ts=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        $gen=& $gpu -i 0 --query-gpu=power.draw,utilization.gpu,memory.used,clocks.gr --format=csv,noheader,nounits
        if($LASTEXITCODE -ne 0) {throw 'Power telemetry unavailable'}
        $gen=$gen.Replace(' ','')
        $p=Get-Process -Name Codex -ErrorAction SilentlyContinue
        $info=$p|Measure-Object -Property PrivateMemorySize64,WorkingSet64,CPU -Sum
        if(-not $info){throw 'Host counters unavailable'}
        $nextCpu=@{}
        foreach($process in $p){
            $key=$process.Id
            $v=$process.CPU
            if($null -ne $v){
                if($previous.ContainsKey($key)){$counter+=[math]::Max(0.0,$v-$previous[$key])}
                $nextCpu[$key]=$v
            }
        }
        $previous=$nextCpu
        $row=@($ts,$gen,$p.Count,[long]$info[0].Sum,[long]$info[1].Sum,[math]::Round($counter,4),$timer.ElapsedMilliseconds)
        $writer.WriteLine(($row -join ','))
        $next=($i+1)*1000-$timer.ElapsedMilliseconds
        if($next -gt 0){Start-Sleep -Milliseconds $next}
    }
} finally {
    if($writer){$writer.Dispose()}
    Pop-Location
}
