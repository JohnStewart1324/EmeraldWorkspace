Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$Dist = Join-Path $Root "frontend\dist"
$Logs = Join-Path $Root "logs"
New-Item -ItemType Directory -Force $Logs | Out-Null

& (Join-Path $Root "backend\.venv\Scripts\python.exe") -m http.server 5173 --bind 127.0.0.1 --directory $Dist *> (Join-Path $Logs "frontend-static.log")
