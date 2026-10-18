Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$Backend = Join-Path $Root "backend"
$Logs = Join-Path $Root "logs"
New-Item -ItemType Directory -Force $Logs | Out-Null

Set-Location $Backend
& (Join-Path $Backend ".venv\Scripts\python.exe") -m uvicorn app.main:app --host 127.0.0.1 --port 8000 *> (Join-Path $Logs "backend.log")
