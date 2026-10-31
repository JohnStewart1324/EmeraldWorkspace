param(
    [string]$ApiBaseUrl = "http://127.0.0.1:8000"
)

$ErrorActionPreference = "Stop"

Write-Host "Clearing locally imported Fidelity CSV, Chase CSV/PDF, and OFX/QFX data..."
$result = Invoke-RestMethod -Method Delete -Uri "$ApiBaseUrl/api/import/data"

Write-Host "Cleared $($result.accounts) accounts, $($result.holdings) holding snapshots, and $($result.transactions) transactions."
