param(
    [string]$AppId = "d75hb5221n937",
    [string]$Branch = "main",
    [string]$Region = "us-east-2"
)

$ErrorActionPreference = "Stop"
$projectDirectory = Split-Path -Parent $PSScriptRoot
$frontendDirectory = Join-Path $projectDirectory "frontend"
$awsCommand = Get-Command aws -ErrorAction SilentlyContinue
$awsExecutable = if ($awsCommand) { $awsCommand.Source } else {
    Join-Path $env:LOCALAPPDATA "Programs/Amazon/AWSCLIV2/aws.exe"
}
if (-not (Test-Path -LiteralPath $awsExecutable)) {
    throw "AWS CLI is unavailable. Install AWS CLI v2 and authenticate before deploying."
}

function Invoke-AwsJson {
    param([string[]]$Arguments)
    $output = & $awsExecutable @Arguments --region $Region --output json --no-cli-pager
    if ($LASTEXITCODE -ne 0) { throw "AWS command failed; deployment stopped." }
    return ($output -join "`n" | ConvertFrom-Json)
}

# Fail before a build or upload if the current login cannot access the target.
$null = Invoke-AwsJson -Arguments @("sts", "get-caller-identity")
$app = Invoke-AwsJson -Arguments @("amplify", "get-app", "--app-id", $AppId)
if ($app.app.repository) {
    throw "This app is Git-connected. Use its configured CI deployment instead of a manual upload."
}
$null = Invoke-AwsJson -Arguments @("amplify", "get-branch", "--app-id", $AppId, "--branch-name", $Branch)

# Production must never revert to a browser-blocked HTTP backend URL.
$productionSettings = Get-Content -LiteralPath (Join-Path $frontendDirectory '.env.production')
$productionApi = ($productionSettings | Where-Object { $_ -match '^VITE_API_BASE_URL=' }) -replace '^VITE_API_BASE_URL=', ''
if (-not $productionApi.StartsWith('https://')) { throw 'Production requires an HTTPS API endpoint.' }
& (Join-Path $PSScriptRoot 'test-api-gateway.ps1') -Endpoint $productionApi

Push-Location $frontendDirectory
try {
    & npm.cmd test
    if ($LASTEXITCODE -ne 0) { throw "Tests failed; nothing was deployed." }
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw "Build failed; nothing was deployed." }
} finally {
    Pop-Location
}

$distDirectory = Join-Path $frontendDirectory "dist"
$expectedHtml = Get-Content -LiteralPath (Join-Path $distDirectory "index.html") -Raw
$assetPattern = '(?:src|href)="\./(assets/[^\"]+)"'
$expectedAssets = @([regex]::Matches($expectedHtml, $assetPattern) | ForEach-Object { $_.Groups[1].Value })
if ($expectedAssets.Count -lt 2) { throw "Build output is missing its fingerprinted JS/CSS assets." }
$temporaryDirectory = Join-Path ([IO.Path]::GetTempPath()) ("midas-deployment-" + [guid]::NewGuid().ToString("N"))
$null = New-Item -ItemType Directory -Path $temporaryDirectory
$zipPath = Join-Path $temporaryDirectory "frontend.zip"
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression
$archive = [IO.Compression.ZipFile]::Open($zipPath, [IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($file in Get-ChildItem -LiteralPath $distDirectory -File -Recurse) {
        # .NET Framework on Windows otherwise writes backslash entry names,
        # which Amplify cannot serve at normal /assets/... URLs.
        $entryName = $file.FullName.Substring($distDirectory.Length + 1).Replace('\', '/')
        $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
            $archive, $file.FullName, $entryName, [IO.Compression.CompressionLevel]::Optimal
        )
    }
} finally { $archive.Dispose() }

$deployment = Invoke-AwsJson -Arguments @("amplify", "create-deployment", "--app-id", $AppId, "--branch-name", $Branch)
# The signed upload URL is a credential: keep it in memory and out of logs.
$null = Invoke-WebRequest -Uri $deployment.zipUploadUrl -Method Put -InFile $zipPath -ContentType "application/zip" -UseBasicParsing
$jobId = $deployment.jobId
$null = Invoke-AwsJson -Arguments @("amplify", "start-deployment", "--app-id", $AppId, "--branch-name", $Branch, "--job-id", $jobId)
Write-Host "Uploaded frontend. Waiting for Amplify deployment $jobId..."
$deadline = [DateTime]::UtcNow.AddMinutes(12)
$previousStatus = ""
do {
    $job = Invoke-AwsJson -Arguments @("amplify", "get-job", "--app-id", $AppId, "--branch-name", $Branch, "--job-id", $jobId)
    $jobStatus = $job.job.summary.status
    if ($jobStatus -ne $previousStatus) { Write-Host "Amplify: $jobStatus"; $previousStatus = $jobStatus }
    if ($jobStatus -in @("FAILED", "CANCELLED")) { throw "Amplify deployment $jobId ended with $jobStatus." }
    if ($jobStatus -eq "SUCCEED") { break }
    if ([DateTime]::UtcNow -ge $deadline) { throw "Timed out waiting for deployment $jobId. Check Amplify before retrying." }
    Start-Sleep -Seconds 10
} while ($true)

$website = "https://$Branch.$($app.app.defaultDomain)/"
$live = Invoke-WebRequest -Uri $website -Headers @{ "Cache-Control" = "no-cache" } -UseBasicParsing
foreach ($asset in $expectedAssets) {
    if (-not $live.Content.Contains($asset)) { throw "Deployment succeeded, but the live page still references older assets: $asset" }
    $assetResponse = Invoke-WebRequest -Uri ($website + $asset) -UseBasicParsing
    $assetPath = Join-Path $distDirectory $asset
    # Verify the deployed bytes too, not just a successful HTML response.
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $liveBytes = $assetResponse.RawContentStream.ToArray()
        $remoteHash = [BitConverter]::ToString($sha.ComputeHash($liveBytes))
        $localHash = [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($assetPath)))
        if ($remoteHash -ne $localHash) { throw "Live asset bytes differ from the local build: $asset" }
    } finally { $sha.Dispose() }
}
Write-Host "Verified live deployment $jobId at $website"
Write-Host "Deployment archive (retained for rollback): $zipPath"
