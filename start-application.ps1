Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Backend = Join-Path $Root "backend"
$Frontend = Join-Path $Root "frontend"
$Logs = Join-Path $Root "logs"
$EnvFile = Join-Path $Root ".env"
$EnvExample = Join-Path $Root ".env.example"
$BackendPython = Join-Path $Backend ".venv\Scripts\python.exe"
$BackendPip = Join-Path $Backend ".venv\Scripts\pip.exe"
$BackendActivate = Join-Path $Backend ".venv\Scripts\Activate.ps1"
$FrontendNodeModules = Join-Path $Frontend "node_modules"
$Npm = "C:\Program Files\nodejs\npm.cmd"

function Write-Step {
    param([string]$Message)
    Write-Host ""
    Write-Host "==> $Message" -ForegroundColor Green
}

function Ensure-Command {
    param(
        [string]$CommandName,
        [string]$HelpText
    )

    if (-not (Get-Command $CommandName -ErrorAction SilentlyContinue)) {
        throw "$CommandName is not available. $HelpText"
    }
}

function Start-Window {
    param(
        [string]$Title,
        [string]$WorkingDirectory,
        [string]$Command
    )

    Start-Process powershell.exe `
        -WorkingDirectory $WorkingDirectory `
        -ArgumentList @(
            "-NoExit",
            "-ExecutionPolicy", "Bypass",
            "-Command", "& { `$Host.UI.RawUI.WindowTitle = '$Title'; $Command }"
        )
}

Write-Step "Checking required tools"
Ensure-Command -CommandName "py" -HelpText "Install Python 3.11+ with the Windows Python launcher."
Ensure-Command -CommandName "powershell.exe" -HelpText "PowerShell is required to launch the app windows."
if (-not (Test-Path $Npm)) {
    throw "npm was not found at $Npm. Install Node.js 20+ first."
}

New-Item -ItemType Directory -Force $Logs | Out-Null

if (-not (Test-Path $EnvFile)) {
    if (-not (Test-Path $EnvExample)) {
        throw "Missing .env.example in the project root."
    }
    Write-Step "Creating .env from .env.example"
    Copy-Item $EnvExample $EnvFile
}

$LegacyDatabaseUrl = "DATABASE_URL=postgresql+psycopg://midas:midas@localhost:5432/midas"
$SqliteDatabaseUrl = "DATABASE_URL=sqlite+pysqlite:///../data/midas.sqlite3"
$EnvText = Get-Content $EnvFile -Raw
if ($EnvText.Contains($LegacyDatabaseUrl)) {
    Write-Step "Switching the default local database from PostgreSQL to embedded SQLite"
    $EnvText.Replace($LegacyDatabaseUrl, $SqliteDatabaseUrl) | Set-Content $EnvFile
    Write-Host "The previous Docker volume is unchanged and can still be recovered." -ForegroundColor Yellow
}

if (-not (Test-Path $BackendPython)) {
    Write-Step "Creating backend virtual environment"
    Push-Location $Backend
    try {
        py -3 -m venv .venv
    } finally {
        Pop-Location
    }
}

Write-Step "Installing backend dependencies if needed"
Push-Location $Backend
try {
    & $BackendPython -c "import fastapi, alembic, sqlalchemy, pdfplumber" 2>$null
    if ($LASTEXITCODE -ne 0) {
        & $BackendPip install -e ".[dev]"
    }
} finally {
    Pop-Location
}

if (-not (Test-Path $FrontendNodeModules)) {
    Write-Step "Installing frontend dependencies"
    Push-Location $Frontend
    try {
        & $Npm install
    } finally {
        Pop-Location
    }
}

Write-Step "Launching backend API window"
Start-Window `
    -Title "Midas Backend" `
    -WorkingDirectory $Backend `
    -Command "& '$BackendActivate'; python -m uvicorn app.main:app --reload"

Write-Step "Launching Electron app window"
Start-Window `
    -Title "Midas Frontend" `
    -WorkingDirectory $Frontend `
    -Command "& '$Npm' run electron:dev"

Write-Step "Application launch started"
Write-Host "Backend window and Electron window are opening now." -ForegroundColor Cyan
Write-Host "If this is your first run, dependency installation may take a minute." -ForegroundColor Cyan
