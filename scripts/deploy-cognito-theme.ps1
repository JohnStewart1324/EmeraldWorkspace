param(
    [string]$UserPoolId = 'us-east-2_yJRkTITZB',
    [string]$ClientId = '6be8ltankqgkdjcajid2enthud',
    [string]$Region = 'us-east-2'
)

$ErrorActionPreference = 'Stop'
$projectDirectory = Split-Path -Parent $PSScriptRoot
$awsCommand = Get-Command aws -ErrorAction SilentlyContinue
$awsExecutable = if ($awsCommand) { $awsCommand.Source } else {
    Join-Path $env:LOCALAPPDATA 'Programs/Amazon/AWSCLIV2/aws.exe'
}
if (-not (Test-Path -LiteralPath $awsExecutable)) { throw 'AWS CLI is unavailable.' }
$cssPath = Join-Path $projectDirectory 'infra/cognito/midas-hosted-ui.css'
$css = [IO.File]::ReadAllText($cssPath)
if ([Text.Encoding]::UTF8.GetByteCount($css) -gt 3072) { throw 'Cognito CSS must remain below 3 KiB.' }
$temporaryDirectory = Join-Path ([IO.Path]::GetTempPath()) ('midas-cognito-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $temporaryDirectory
$logoPath = Join-Path $temporaryDirectory 'midas-logo.png'
& (Join-Path $PSScriptRoot 'build-cognito-logo.ps1') -OutputPath $logoPath
if ((Get-Item -LiteralPath $logoPath).Length -gt 100KB) { throw 'Cognito logo exceeds 100 KiB.' }

$original = & $awsExecutable cognito-idp get-ui-customization --user-pool-id $UserPoolId --client-id $ClientId --region $Region --output json --no-cli-pager
if ($LASTEXITCODE -ne 0) { throw 'Could not read current Cognito branding; nothing was changed.' }
$backupPath = Join-Path $temporaryDirectory 'previous-branding.json'
[IO.File]::WriteAllText($backupPath, ($original -join "`n"))

# Branding only: do not update the app client, user pool, domain, or security settings.
$null = & $awsExecutable cognito-idp set-ui-customization --user-pool-id $UserPoolId --client-id $ClientId --region $Region --css "file://$cssPath" --image-file "fileb://$logoPath" --output json --no-cli-pager
if ($LASTEXITCODE -ne 0) { throw 'Cognito rejected the theme. Check the reported validation error.' }
$result = & $awsExecutable cognito-idp get-ui-customization --user-pool-id $UserPoolId --client-id $ClientId --region $Region --output json --no-cli-pager
if ($LASTEXITCODE -ne 0) { throw 'Could not verify deployed Cognito branding.' }
$current = ($result -join "`n" | ConvertFrom-Json).UICustomization
if ($current.CSS.Replace("`r`n", "`n") -ne $css.Replace("`r`n", "`n") -or -not $current.ImageUrl) {
    throw 'Cognito branding does not match the supplied theme.'
}
Write-Host "Verified Cognito theme for $ClientId in $Region."
Write-Host "Previous branding: $backupPath"
Write-Host 'Browser/CDN updates can take about a minute to appear.'
