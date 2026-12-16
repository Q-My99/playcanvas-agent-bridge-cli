$ErrorActionPreference='Stop'
$base=Join-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) 'tmp/custom-tools'
$ext=Get-ChildItem "$env:USERPROFILE\.vscode\extensions" -Directory -Filter 'ms-edgedevtools.vscode-edge-devtools-*' |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
if (-not $ext) { throw 'Install Microsoft Edge Tools for VS Code first.' }
$profileDir=Join-Path $base 'edge-profile'
New-Item -ItemType Directory -Path "$profileDir/User","$base/extensions" -Force | Out-Null
$testPort=[System.Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
$testPort.Start()
$ep=$testPort.LocalEndpoint.Port
$testPort.Stop()
@{
  'vscode-edge-devtools.port'=$ep
  'vscode-edge-devtools.headless'=$true
  'vscode-edge-devtools.userDataDir'="$base\edge-data"
  'telemetry.telemetryLevel'='off'
  'workbench.startupEditor'='none'
} | ConvertTo-Json | Set-Content "$profileDir/User/settings.json" -Encoding utf8
$start=[DateTime]::UtcNow
code --user-data-dir "$profileDir" --extensions-dir "$base\extensions" --extensionDevelopmentPath="$ext" --extensionTestsPath="$PSScriptRoot\edge.cjs" --new-window --skip-welcome --skip-release-notes --wait
$result=Get-Item "$base/edge-result.json"
if ($result.LastWriteTimeUtc -lt $start) {throw 'No new Edge test result'}
$report=Get-Content $result.FullName -Raw -Encoding UTF8
$report
if ($LASTEXITCODE -ne 0 -or -not ($report | ConvertFrom-Json).ok) {throw 'Edge test failed'}
