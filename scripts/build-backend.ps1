Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$Backend = Join-Path $Root "backend"
$Python = Join-Path $Backend ".venv\Scripts\python.exe"

if (-not (Test-Path $Python)) {
    throw "Backend virtual environment is missing. Run start-application.ps1 once first."
}

Push-Location $Backend
try {
    & $Python -m pip install -e ".[dev]"
    if ($LASTEXITCODE -ne 0) { throw "Backend dependency installation failed." }
    & $Python -m PyInstaller `
        --noconfirm `
        --clean `
        --onefile `
        --name midas-backend `
        --collect-all pdfplumber `
        --collect-all cryptography `
        app\desktop_entry.py
    if ($LASTEXITCODE -ne 0) { throw "Backend packaging failed." }
} finally {
    Pop-Location
}
