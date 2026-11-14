param(
    [string]$Endpoint = 'https://n365mkczxj.execute-api.us-east-2.amazonaws.com',
    [string]$WebsiteOrigin = 'https://www.emeraldworkspace.com',
    [int]$Attempts = 1
)

$ErrorActionPreference = 'Stop'
if (-not $Endpoint.StartsWith('https://')) { throw 'The browser API endpoint must use HTTPS.' }
Add-Type -AssemblyName System.Net.Http
$handler = New-Object Net.Http.HttpClientHandler
$handler.AllowAutoRedirect = $false
$client = New-Object Net.Http.HttpClient $handler
$client.Timeout = [TimeSpan]::FromSeconds(20)

function Request {
    param([string]$Path, [string]$Method = 'GET', [hashtable]$Headers = @{})
    $request = New-Object Net.Http.HttpRequestMessage ([Net.Http.HttpMethod]::new($Method)), ($Endpoint.TrimEnd('/') + $Path)
    $response = $null
    try {
        foreach ($key in $Headers.Keys) { $null = $request.Headers.TryAddWithoutValidation($key, [string]$Headers[$key]) }
        $response = $client.SendAsync($request).GetAwaiter().GetResult()
        $origin = if ($response.Headers.Contains('Access-Control-Allow-Origin')) {
            $response.Headers.GetValues('Access-Control-Allow-Origin') -join ','
        } else { '' }
        return @{
            Status = [int]$response.StatusCode
            Origin = $origin
            Body = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        }
    } finally {
        if ($response) { $response.Dispose() }
        $request.Dispose()
    }
}

try {
    for ($attempt = 1; $attempt -le $Attempts; $attempt++) {
        $health = Request '/health'
        if ($health.Status -eq 200) { break }
        if ($attempt -lt $Attempts) { Start-Sleep -Seconds 5 }
    }
    if ($health.Status -ne 200 -or ($health.Body | ConvertFrom-Json).status -ne 'ok') {
        throw 'HTTPS health check failed; do not publish the frontend against this endpoint.'
    }
    $unauthenticated = Request '/api/accounts' -Headers @{ Origin = $WebsiteOrigin }
    if ($unauthenticated.Status -ne 401 -or $unauthenticated.Origin -ne $WebsiteOrigin) {
        throw 'Protected API routes must reject anonymous requests and expose CORS to the website.'
    }
    $forged = Request '/api/accounts' -Headers @{ Origin = $WebsiteOrigin; Authorization = 'Bearer invalid-test-token' }
    if ($forged.Status -ne 401) { throw 'An invalid token was not rejected.' }
    $plaidWebhook = Request '/api/integrations/fidelity/webhook' -Method 'POST'
    if ($plaidWebhook.Status -ne 401 -or $plaidWebhook.Body -notmatch 'Missing webhook signature') {
        throw 'Plaid webhook route did not reach the signature-verifying backend handler.'
    }
    $preflight = Request '/api/import/csv' -Method 'OPTIONS' -Headers @{
        Origin = $WebsiteOrigin
        'Access-Control-Request-Method' = 'POST'
        'Access-Control-Request-Headers' = 'authorization,content-type'
    }
    if ($preflight.Status -notin @(200, 204) -or $preflight.Origin -ne $WebsiteOrigin) {
        throw 'Upload CORS preflight failed.'
    }
    $untrusted = Request '/api/accounts' -Headers @{ Origin = 'https://untrusted.example' }
    if ($untrusted.Origin) { throw 'An untrusted website received CORS permission.' }
    Write-Host 'Gateway checks passed: HTTPS health, protected-route rejection, Plaid webhook signature gate, upload preflight, restricted CORS.'
} finally {
    $client.Dispose(); $handler.Dispose()
}
