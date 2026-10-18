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
Ensure-Command -CommandName "docker" -HelpText "Install Docker Desktop and make sure it is running."
Ensure-Command -CommandName "python" -HelpText "Install Python 3.11+ and add it to PATH."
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

Write-Step "Starting PostgreSQL with Docker"
Push-Location $Root
try {
    docker info | Out-Null
    docker compose up -d postgres
} finally {
    Pop-Location
}

if (-not (Test-Path $BackendPython)) {
    Write-Step "Creating backend virtual environment"
    Push-Location $Backend
    try {
        python -m venv .venv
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

Write-Step "Running database migrations"
Push-Location $Backend
try {
    & $BackendPython -m alembic upgrade head
} finally {
    Pop-Location
}

Write-Step "Launching backend API window"
Start-Window `
    -Title "Portfolio Tracker Backend" `
    -WorkingDirectory $Backend `
    -Command "& '$BackendActivate'; python -m uvicorn app.main:app --reload"

Write-Step "Launching Electron app window"
Start-Window `
    -Title "Portfolio Tracker Frontend" `
    -WorkingDirectory $Frontend `
    -Command "& '$Npm' run electron:dev"

Write-Step "Application launch started"
Write-Host "Backend window and Electron window are opening now." -ForegroundColor Cyan
Write-Host "If this is your first run, give Docker and npm a minute to settle." -ForegroundColor Cyan
