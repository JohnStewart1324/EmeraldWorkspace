# Apply Emerald branding to the Cognito managed login pages (sign-in, sign-up,
# password reset). Branding only: the app client, user pool, domain, Google
# provider, MFA and password policy are never changed.
#
# Colours and layout: infra/cognito/managed-login-settings.json
# Logo: scripts/build-managed-login-logo.py (regenerated on each run)
# Favicons: frontend/public/favicon.ico and emerald-favicon.svg
#
# The old classic hosted UI theme (infra/cognito/midas-hosted-ui.css) no longer
# shows while the domain uses managed login version 2.

$ErrorActionPreference = 'Stop'
$projectDirectory = Split-Path -Parent $PSScriptRoot
$python = Join-Path $projectDirectory '.venv/Scripts/python.exe'
if (-not (Test-Path -LiteralPath $python)) { $python = 'python' }

# The AWS CLI handles every sign-in method; pass its short-lived credentials to
# Python for this run only.
$credentials = aws configure export-credentials --format process | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or -not $credentials.AccessKeyId) { throw 'AWS credentials are unavailable. Sign in to AWS and retry.' }
$env:AWS_ACCESS_KEY_ID = $credentials.AccessKeyId
$env:AWS_SECRET_ACCESS_KEY = $credentials.SecretAccessKey
$env:AWS_SESSION_TOKEN = $credentials.SessionToken
try {
    & $python (Join-Path $PSScriptRoot 'deploy_managed_login_branding.py')
    if ($LASTEXITCODE -ne 0) { throw 'Managed login branding was not applied.' }
} finally {
    Remove-Item Env:AWS_ACCESS_KEY_ID, Env:AWS_SECRET_ACCESS_KEY, Env:AWS_SESSION_TOKEN -ErrorAction SilentlyContinue
}
