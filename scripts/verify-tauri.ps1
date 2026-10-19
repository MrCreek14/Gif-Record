param([switch]$DesktopSmoke, [switch]$SkipBuild, [string]$Binary)
$ErrorActionPreference = 'Stop'
$project = Split-Path $PSScriptRoot -Parent
$appRoot = Join-Path $project 'tauri-app'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$output = Join-Path $project "artifacts/tauri-check-$stamp"
New-Item -ItemType Directory -Path $output -Force | Out-Null

function Invoke-Check {
    param([string]$Program, [string[]]$CommandArgs, [string]$Log)
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $Program @CommandArgs 2>&1 | Tee-Object -FilePath (Join-Path $output $Log)
    } finally {
        $ErrorActionPreference = $previous
    }
    if ($LASTEXITCODE -ne 0) { throw "Check failed $Program" }
}

if (!$SkipBuild) {
    Push-Location $appRoot
    try {
        Invoke-Check node @('node_modules/typescript/bin/tsc','-p','tsconfig.json','--noEmit') 'typecheck.log'
        Invoke-Check node @('node_modules/vitest/vitest.mjs','run') 'frontend-tests.log'
        Invoke-Check cargo @('test','--manifest-path','src-tauri/Cargo.toml','--lib') 'rust-tests.log'
        Invoke-Check cargo @('tauri','build','--no-bundle') 'release-build.log'
    } finally { Pop-Location }
    New-Item -ItemType Directory -Path (Join-Path $project 'dist-tauri') -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $appRoot 'src-tauri/target/release/lightgif.exe') -Destination (Join-Path $project 'dist-tauri/lightgif.exe')
}

if ($DesktopSmoke) {
    $ready = Join-Path $output 'target.json'
    $targetScript = Join-Path $PSScriptRoot 'smoke-target.ps1'
    $target = Start-Process powershell.exe -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',"`"$targetScript`"",'-ReadyFile',"`"$ready`"",'-LifetimeSeconds','180') -WindowStyle Hidden -PassThru -RedirectStandardError (Join-Path $output 'target-error.log') -RedirectStandardOutput (Join-Path $output 'target-output.log')
    try {
        $deadline = (Get-Date).AddSeconds(10)
        while (!(Test-Path -LiteralPath $ready)) {
            if ((Get-Date) -gt $deadline -or $target.HasExited) { throw 'Target did not start' }
            Start-Sleep -Milliseconds 100
        }
        $bounds = Get-Content -LiteralPath $ready -Raw | ConvertFrom-Json
        if ($bounds.x -ne 100 -or $bounds.y -ne 100 -or $bounds.width -ne 200 -or $bounds.height -ne 150) { throw 'Unexpected target bounds' }
        if (!$Binary) { $Binary = Join-Path $project 'dist-tauri/lightgif.exe' }
        $check = Start-Process -FilePath $Binary -ArgumentList @('--ui-check',"`"$output`"") -WindowStyle Hidden -PassThru
        if (!$check.WaitForExit(120000)) { Stop-Process -Id $check.Id; throw 'Desktop check timed out' }
        if ($check.ExitCode -ne 0) { throw "Desktop exit $($check.ExitCode)" }
        $report = Get-Content -LiteralPath (Join-Path $output 'ipc-check.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        if (!$report.ok) { throw $report.error }
        foreach ($flag in @('dialog','persisted','startupToggle','minimizeToTray','restore','closeAsk','closeCancel','systemClose','rememberTray','normalMinimize')) {
            if ($report.preferences.$flag -ne $true) { throw "Missing preferences check $flag" }
        }
        if ($report.bottomControls.Count -ne 2) { throw 'Missing bottom controls regression checks' }
        $required = @('sourceCatalog','windowMovement','fixedCanvas','minimizePaused','restoreManual','closedSaved','fullscreenCancelable','optionsLocked','repeatSources','shortcutSources','nativePreview','previewRestricted','fps24','fps30','optimizeColors')
        foreach ($flag in $required) {
            if ($report.corporate.$flag -ne $true) { throw "Missing check $flag" }
        }
        foreach ($proof in @('fullscreenControls','largeRegionControls')) {
            if ($report.corporate.$proof.controls.excluded -ne $true -or $report.corporate.$proof.controls.outside -ne $false) { throw "Missing floating controls check $proof" }
        }
        $report | ConvertTo-Json -Depth 10
        # GIF 帧延迟按 10ms 量化，允许一帧（15fps≈67ms）量级的累计误差
        $minimum = [Math]::Max(0, [int]$report.elapsedMs - 80)
        $maximum = [int]$report.elapsedMs + 80
        Invoke-Check python @((Join-Path $PSScriptRoot 'decode_gif.py'),(Join-Path $output 'ipc-smoke.gif'),'--min-frames','15','--loop','0','--min-total-ms',"$minimum",'--max-total-ms',"$maximum",'--require-change') 'decode.log'
        foreach ($name in @('window','fullscreen','large-region','default','optimized')) {
            Invoke-Check python @((Join-Path $PSScriptRoot 'decode_gif.py'),(Join-Path $output "$name.gif"),'--min-frames','2','--loop','0','--require-change') "$name-decode.log"
        }
        Invoke-Check python @('-X','utf8',(Join-Path $PSScriptRoot 'verify_corporate_gifs.py'),$output) 'corporate-pixels.log'
    } finally {
        if (!$target.HasExited) { Stop-Process -Id $target.Id }
    }
}
Write-Output "Verification artifacts $output"
