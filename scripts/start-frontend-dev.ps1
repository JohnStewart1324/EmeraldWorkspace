Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$Frontend = Join-Path $Root "frontend"
$Logs = Join-Path $Root "logs"
New-Item -ItemType Directory -Force $Logs | Out-Null

Set-Location $Frontend
& "C:\Program Files\nodejs\npm.cmd" run dev *> (Join-Path $Logs "frontend.log")
