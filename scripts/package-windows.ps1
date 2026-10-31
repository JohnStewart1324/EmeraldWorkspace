Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
& (Join-Path $PSScriptRoot "build-backend.ps1")

Push-Location (Join-Path $Root "frontend")
try {
    npm install
    if ($LASTEXITCODE -ne 0) { throw "Frontend dependency installation failed." }
    npm run package:windows
    if ($LASTEXITCODE -ne 0) { throw "Windows packaging failed." }
} finally {
    Pop-Location
}
