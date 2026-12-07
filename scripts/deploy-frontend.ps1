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

# Ad platforms configured in .env.production (see frontend/src/lib/adTracking.ts)
# get only the CSP sources their tags need. With no ids set, the CSP is unchanged.
$productionSettings = Get-Content -LiteralPath (Join-Path $frontendDirectory '.env.production')
function Test-ProductionSetting([string]$Name) {
    return [bool]($productionSettings | Where-Object { $_ -match "^$Name=\S+" })
}
$adScriptSources = @(); $adConnectSources = @(); $adFrameSources = @()
if (Test-ProductionSetting 'VITE_GOOGLE_ADS_ID') {
    $adScriptSources += 'https://www.googletagmanager.com', 'https://www.googleadservices.com', 'https://googleads.g.doubleclick.net'
    $adConnectSources += 'https://www.googletagmanager.com', 'https://www.google.com', 'https://www.googleadservices.com', 'https://googleads.g.doubleclick.net'
    $adFrameSources += 'https://td.doubleclick.net', 'https://www.googletagmanager.com'
}
if (Test-ProductionSetting 'VITE_REDDIT_PIXEL_ID') {
    $adScriptSources += 'https://www.redditstatic.com'
    $adConnectSources += 'https://alb.reddit.com', 'https://pixel-config.reddit.com', 'https://conversions-config.reddit.com'
}
if (Test-ProductionSetting 'VITE_X_PIXEL_ID') {
    $adScriptSources += 'https://static.ads-twitter.com'
    $adConnectSources += 'https://analytics.twitter.com', 'https://ads-twitter.com', 'https://ads-api.twitter.com'
}
if (Test-ProductionSetting 'VITE_LINKEDIN_PARTNER_ID') {
    $adScriptSources += 'https://snap.licdn.com'
    $adConnectSources += 'https://px.ads.linkedin.com'
}
if (Test-ProductionSetting 'VITE_MICROSOFT_UET_ID') {
    $adScriptSources += 'https://bat.bing.net', 'https://bat.bing.com'
    $adConnectSources += 'https://bat.bing.net', 'https://bat.bing.com'
}
if (Test-ProductionSetting 'VITE_TIKTOK_PIXEL_ID') {
    $adScriptSources += 'https://analytics.tiktok.com'
    $adConnectSources += 'https://analytics.tiktok.com', 'https://analytics-ipv6.tiktokw.us'
}
$adScript = if ($adScriptSources) { ' ' + ($adScriptSources -join ' ') } else { '' }
$adConnect = if ($adConnectSources) { ' ' + ($adConnectSources -join ' ') } else { '' }
$adFrame = if ($adFrameSources) { ' ' + ($adFrameSources -join ' ') } else { '' }

# Keep browser-side protections on the hosted site, including deployments made
# from this script. The API remains the only place that receives financial data.
$customHeaders = @"
customHeaders:
  - pattern: '**'
    headers:
      - key: Strict-Transport-Security
        value: max-age=31536000; includeSubDomains
      - key: Content-Security-Policy
        value: "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self' https://auth.emeraldworkspace.com https://*.auth.us-east-2.amazoncognito.com; script-src 'self' https://cdn.plaid.com$adScript; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: https:; connect-src 'self' https://n365mkczxj.execute-api.us-east-2.amazonaws.com https://auth.emeraldworkspace.com https://*.auth.us-east-2.amazoncognito.com https://cognito-idp.us-east-2.amazonaws.com https://*.plaid.com$adConnect; frame-src https://*.plaid.com$adFrame; worker-src 'self' blob:; upgrade-insecure-requests"
      - key: X-Content-Type-Options
        value: nosniff
      - key: X-Frame-Options
        value: DENY
      - key: Referrer-Policy
        value: strict-origin-when-cross-origin
      - key: Permissions-Policy
        value: camera=(), microphone=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)
  - pattern: '**/sw.js'
    headers:
      - key: Cache-Control
        value: no-cache
"@
$headersPath = Join-Path ([IO.Path]::GetTempPath()) ("midas-amplify-headers-" + [guid]::NewGuid().ToString("N") + ".yml")
[IO.File]::WriteAllText($headersPath, $customHeaders)
try {
    $null = Invoke-AwsJson -Arguments @("amplify", "update-app", "--app-id", $AppId, "--custom-headers", "file://$headersPath")
} finally {
    Remove-Item -LiteralPath $headersPath -Force -ErrorAction SilentlyContinue
}


# Production must never revert to a browser-blocked HTTP backend URL.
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
$assetPattern = '(?:src|href)="(?:\./|/)(assets/[^\"]+)"'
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

# Keep client-side legal and application routes reachable on direct navigation.
# Public pages built to dist/<page>/index.html (frontend/src/lib/staticPages.ts) are
# served from their own file, so each has its own title and canonical address.
# Applied only after the new files are live, so these rules never point at a missing file.
# Permanently (301) redirect the bare domain to www so search engines rank one address.
$staticPagePaths = @(Get-ChildItem -LiteralPath $distDirectory -Filter index.html -File -Recurse |
    Where-Object { $_.DirectoryName -ne (Resolve-Path -LiteralPath $distDirectory).Path } |
    ForEach-Object { '/' + $_.DirectoryName.Substring((Resolve-Path -LiteralPath $distDirectory).Path.Length + 1).Replace('\', '/') } |
    Sort-Object)
$staticPageRules = ($staticPagePaths | ForEach-Object {
    "  { ""source"": ""$_"", ""target"": ""$_/index.html"", ""status"": ""200"" },`n  { ""source"": ""$_/"", ""target"": ""$_/index.html"", ""status"": ""200"" },"
}) -join "`n"
$customRules = @'
[
  {
    "source": "https://emeraldworkspace.com",
    "target": "https://www.emeraldworkspace.com",
    "status": "301"
  },
  {
    "source": "https://emeraldworkspace.com/<*>",
    "target": "https://www.emeraldworkspace.com/<*>",
    "status": "301"
  },
  __STATIC_PAGE_RULES__
  {
    "source": "</^[^.]+$|\\.(?!(css|gif|ico|jpg|js|pdf|png|txt|svg|webmanifest|webp|woff|woff2|ttf|xml|json)$)([^.]+$)/>",
    "target": "/index.html",
    "status": "200"
  }
]
'@
$rulesPath = Join-Path ([IO.Path]::GetTempPath()) ("midas-amplify-rules-" + [guid]::NewGuid().ToString("N") + ".json")
$customRules = $customRules.Replace('  __STATIC_PAGE_RULES__', $staticPageRules)
$null = $customRules | ConvertFrom-Json
[IO.File]::WriteAllText($rulesPath, $customRules)
try {
    $null = Invoke-AwsJson -Arguments @("amplify", "update-app", "--app-id", $AppId, "--custom-rules", "file://$rulesPath")
} finally {
    Remove-Item -LiteralPath $rulesPath -Force -ErrorAction SilentlyContinue
}

$website = "https://$Branch.$($app.app.defaultDomain)/"
# Amplify reports SUCCEED a little before its CDN serves the new index.html,
# so poll (with a cache-busting query) before treating old assets as a failure.
$liveDeadline = [DateTime]::UtcNow.AddMinutes(3)
do {
    $live = Invoke-WebRequest -Uri ($website + "?v=" + [Guid]::NewGuid().ToString("N")) -Headers @{ "Cache-Control" = "no-cache" } -UseBasicParsing
    $missingAssets = @($expectedAssets | Where-Object { -not $live.Content.Contains($_) })
    if ($missingAssets.Count -eq 0) { break }
    if ([DateTime]::UtcNow -ge $liveDeadline) {
        throw "Deployment $jobId succeeded, but after 3 minutes the live page still does not reference the new build: $($missingAssets -join ', ')"
    }
    Write-Host "Waiting for the CDN to serve the new build..."
    Start-Sleep -Seconds 10
} while ($true)
foreach ($asset in $expectedAssets) {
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
# Each public page must serve its own canonical address, not the home page's.
$pageDeadline = [DateTime]::UtcNow.AddMinutes(3)
foreach ($pagePath in $staticPagePaths) {
    do {
        $pageResponse = Invoke-WebRequest -Uri ($website.TrimEnd('/') + $pagePath + "?v=" + [Guid]::NewGuid().ToString("N")) -Headers @{ "Cache-Control" = "no-cache" } -UseBasicParsing
        if ($pageResponse.Content.Contains("<link rel=""canonical"" href=""https://www.emeraldworkspace.com$pagePath"" />")) { break }
        if ([DateTime]::UtcNow -ge $pageDeadline) { throw "Deployment $jobId is live, but $pagePath does not serve its own canonical address." }
        Write-Host "Waiting for $pagePath to serve its own page..."
        Start-Sleep -Seconds 10
    } while ($true)
}
Write-Host "Verified $($staticPagePaths.Count) public pages serve their own HTML."
Write-Host "Verified live deployment $jobId at $website"
Write-Host "Deployment archive (retained for rollback): $zipPath"
