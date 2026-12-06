param(
    # Configure a separately named gateway (for example 'midas-https-test') to try
    # an origin change before applying it to the live gateway.
    [string]$Name = '',
    # Override backendConnection from the config file ('private' or 'public').
    [string]$Connection = ''
)
$ErrorActionPreference = 'Stop'
$projectDirectory = Split-Path -Parent $PSScriptRoot
$settings = Get-Content -LiteralPath (Join-Path $projectDirectory 'infra/api-gateway-config.json') -Raw | ConvertFrom-Json
if ($Name) { $settings.name = $Name }
$connection = if ($Connection) { $Connection } else { [string]$settings.backendConnection }
# 'private': reach the single API instance through the VPC link and Cloud Map
# (infra/private-origin.json, scripts/configure_private_origin.py).
# 'public': the old HTTPS load-balancer origin in backendOrigin (rollback only).
$usePrivateOrigin = $connection -eq 'private'
if ($usePrivateOrigin) {
    $privateOrigin = Get-Content -LiteralPath (Join-Path $projectDirectory 'infra/private-origin.json') -Raw | ConvertFrom-Json
}
$awsCommand = Get-Command aws -ErrorAction SilentlyContinue
$awsExecutable = if ($awsCommand) { $awsCommand.Source } else {
    Join-Path $env:LOCALAPPDATA 'Programs/Amazon/AWSCLIV2/aws.exe'
}
if (-not (Test-Path -LiteralPath $awsExecutable)) { throw 'AWS CLI is unavailable.' }
$temporaryDirectory = Join-Path ([IO.Path]::GetTempPath()) ('midas-gateway-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $temporaryDirectory
try {

function Invoke-AwsJson {
    param([string[]]$Arguments)
    $output = & $awsExecutable @Arguments --region $settings.region --output json --no-cli-pager
    if ($LASTEXITCODE -ne 0) { throw 'AWS command failed. Existing resources were not deleted; rerun after resolving the error.' }
    if ($output) { return ($output -join "`n" | ConvertFrom-Json) }
}

function Invoke-GatewayPayload {
    param([string]$Operation, [hashtable]$Payload)
    $path = Join-Path $temporaryDirectory ($Operation + '.json')
    [IO.File]::WriteAllText($path, ($Payload | ConvertTo-Json -Depth 12))
    return Invoke-AwsJson -Arguments @('apigatewayv2', $Operation, '--cli-input-json', "file://$path")
}

$identity = Invoke-AwsJson -Arguments @('sts', 'get-caller-identity')
if ($identity.Account -ne $settings.expectedAccountId) { throw 'Wrong AWS project. Nothing was changed.' }
# The gateway proves to the origin that a request passed its JWT and rate-limit
# controls by sending this shared secret; the API rejects requests without it.
$originVerify = (Invoke-AwsJson -Arguments @('secretsmanager', 'get-secret-value', '--secret-id', $settings.originVerifySecretName)).SecretString
if (-not $originVerify) { throw 'The origin-verify secret is empty. Nothing was changed.' }
$apis = Invoke-AwsJson -Arguments @('apigatewayv2', 'get-apis')
$matching = @($apis.Items | Where-Object { $_.Name -eq $settings.name })
if ($matching.Count -gt 1) { throw 'More than one gateway has this name. Resolve the exact API before proceeding.' }
$cors = @{
    AllowOrigins = @($settings.websiteOrigin)
    AllowMethods = @('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS')
    AllowHeaders = @('authorization', 'content-type')
    MaxAge = 300
}
if ($matching.Count -eq 0) {
    $api = Invoke-GatewayPayload 'create-api' @{
        Name = $settings.name; ProtocolType = 'HTTP'; CorsConfiguration = $cors
        Description = 'HTTPS front door for the existing Midas API. Backend and database remain unchanged.'
        Tags = @{ Application = 'Midas'; Purpose = 'HTTPS-front-door' }
    }
} else {
    $api = $matching[0]
    $null = Invoke-GatewayPayload 'update-api' @{ ApiId = $api.ApiId; CorsConfiguration = $cors }
}
$apiId = $api.ApiId
Write-Host "Configuring existing-backend HTTPS gateway $apiId..."

$authorizers = Invoke-AwsJson -Arguments @('apigatewayv2', 'get-authorizers', '--api-id', $apiId)
$authorizer = @($authorizers.Items | Where-Object { $_.Name -eq 'midas-cognito' }) | Select-Object -First 1
$authorizerPayload = @{
    ApiId = $apiId; Name = 'midas-cognito'; AuthorizerType = 'JWT'
    IdentitySource = @('$request.header.Authorization')
    JwtConfiguration = @{ Issuer = $settings.cognitoIssuer; Audience = @($settings.cognitoClientId) }
}
if ($authorizer) {
    $authorizerPayload.AuthorizerId = $authorizer.AuthorizerId
    $authorizer = Invoke-GatewayPayload 'update-authorizer' $authorizerPayload
} else {
    $authorizer = Invoke-GatewayPayload 'create-authorizer' $authorizerPayload
}

$integrations = Invoke-AwsJson -Arguments @('apigatewayv2', 'get-integrations', '--api-id', $apiId)
$integrationIds = @{}
foreach ($kind in @('api', 'analytics', 'webhook', 'plaid-webhook', 'email-unsubscribe', 'health')) {
    $description = "midas-$kind-proxy"
    $integration = @($integrations.Items | Where-Object { $_.Description -eq $description }) | Select-Object -First 1
    $uri = if ($kind -eq 'api') {
        "$($settings.backendOrigin)/api/{proxy}"
    } elseif ($kind -eq 'analytics') {
        "$($settings.backendOrigin)/api/analytics/events"
    } elseif ($kind -eq 'webhook') {
        "$($settings.backendOrigin)/api/billing/webhook"
    } elseif ($kind -eq 'plaid-webhook') {
        "$($settings.backendOrigin)/api/integrations/fidelity/webhook"
    } elseif ($kind -eq 'email-unsubscribe') {
        "$($settings.backendOrigin)/api/email/unsubscribe"
    } else {
        "$($settings.backendOrigin)/health"
    }
    $payload = @{
        ApiId = $apiId; Description = $description; IntegrationType = 'HTTP_PROXY'
        IntegrationMethod = $(if ($kind -in @('analytics', 'email-unsubscribe')) { 'POST' } else { 'ANY' }); IntegrationUri = $uri; PayloadFormatVersion = '1.0'
        TimeoutInMillis = 30000; ConnectionType = 'INTERNET'
        # x-client-ip carries the caller's real address (visitors cannot set it);
        # behind the gateway x-forwarded-for only shows the gateway itself.
        RequestParameters = @{
            'overwrite:header.x-origin-verify' = $originVerify
            'overwrite:header.x-client-ip' = '$context.identity.sourceIp'
        }
    }
    if ($usePrivateOrigin) {
        # Private integrations forward the original request path to the instance.
        $payload.IntegrationUri = $privateOrigin.cloudMapServiceArn
        $payload.ConnectionType = 'VPC_LINK'
        $payload.ConnectionId = $privateOrigin.vpcLinkId
    }
    if ($integration) {
        $payload.IntegrationId = $integration.IntegrationId
        $integration = Invoke-GatewayPayload 'update-integration' $payload
    } else {
        $integration = Invoke-GatewayPayload 'create-integration' $payload
    }
    $integrationIds[$kind] = $integration.IntegrationId
}

$routes = Invoke-AwsJson -Arguments @('apigatewayv2', 'get-routes', '--api-id', $apiId)
foreach ($routeDefinition in @(
    @{ Key = 'POST /api/analytics/events'; Kind = 'analytics'; Auth = 'NONE' },
    @{ Key = 'ANY /api/{proxy+}'; Kind = 'api'; Auth = 'JWT' },
    @{ Key = 'OPTIONS /api/{proxy+}'; Kind = 'api'; Auth = 'NONE' },
    @{ Key = 'POST /api/billing/webhook'; Kind = 'webhook'; Auth = 'NONE' },
    @{ Key = 'POST /api/integrations/fidelity/webhook'; Kind = 'plaid-webhook'; Auth = 'NONE' },
    # Unsubscribe links in emails work without signing in; a signed token in the URL names the user.
    @{ Key = 'POST /api/email/unsubscribe'; Kind = 'email-unsubscribe'; Auth = 'NONE' },
    @{ Key = 'GET /health'; Kind = 'health'; Auth = 'NONE' }
)) {
    $payload = @{
        ApiId = $apiId; RouteKey = $routeDefinition.Key
        Target = "integrations/$($integrationIds[$routeDefinition.Kind])"
        AuthorizationType = $routeDefinition.Auth
    }
    if ($routeDefinition.Auth -eq 'JWT') { $payload.AuthorizerId = $authorizer.AuthorizerId }
    $route = @($routes.Items | Where-Object { $_.RouteKey -eq $routeDefinition.Key }) | Select-Object -First 1
    if ($route) {
        $payload.RouteId = $route.RouteId
        $null = Invoke-GatewayPayload 'update-route' $payload
    } else {
        $null = Invoke-GatewayPayload 'create-route' $payload
    }
}

# Log request IDs, route templates and status only: never tokens, bodies or account data.
$logName = '/aws/apigateway/midas-https'
$logGroups = Invoke-AwsJson -Arguments @('logs', 'describe-log-groups', '--log-group-name-prefix', $logName)
$logGroup = @($logGroups.logGroups | Where-Object { $_.logGroupName -eq $logName }) | Select-Object -First 1
if (-not $logGroup) { $null = Invoke-AwsJson -Arguments @('logs', 'create-log-group', '--log-group-name', $logName) }
$null = Invoke-AwsJson -Arguments @('logs', 'put-retention-policy', '--log-group-name', $logName, '--retention-in-days', '7')
$logArn = "arn:aws:logs:$($settings.region):$($identity.Account):log-group:$logName"
$stages = Invoke-AwsJson -Arguments @('apigatewayv2', 'get-stages', '--api-id', $apiId)
$stagePayload = @{
    ApiId = $apiId; StageName = '$default'; AutoDeploy = $true
    # Shared by every visitor, so it must cover busy moments (each app open
    # sends several requests). The public analytics counter gets its own small
    # allowance below, so spam there cannot use up everyone else's.
    DefaultRouteSettings = @{ ThrottlingRateLimit = 50; ThrottlingBurstLimit = 100 }
    RouteSettings = @{
        'POST /api/analytics/events' = @{ ThrottlingRateLimit = 5; ThrottlingBurstLimit = 10 }
        'POST /api/email/unsubscribe' = @{ ThrottlingRateLimit = 2; ThrottlingBurstLimit = 5 }
    }
    AccessLogSettings = @{
        DestinationArn = $logArn
        Format = '{"requestId":"$context.requestId","routeKey":"$context.routeKey","status":"$context.status","latency":"$context.responseLatency"}'
    }
}
if (@($stages.Items | Where-Object { $_.StageName -eq '$default' }).Count -gt 0) {
    $null = Invoke-GatewayPayload 'update-stage' $stagePayload
} else {
    $null = Invoke-GatewayPayload 'create-stage' $stagePayload
}
& (Join-Path $PSScriptRoot 'test-api-gateway.ps1') -Endpoint $api.ApiEndpoint -WebsiteOrigin $settings.websiteOrigin -Attempts 12
Write-Host "HTTPS gateway ready: $($api.ApiEndpoint)"
Write-Host 'Private API routes require Cognito JWTs. Health and CORS preflight are intentionally public.'
if ($usePrivateOrigin) {
    Write-Host 'The gateway reaches the API instance privately through VPC link and Cloud Map.'
} else {
    Write-Host "The gateway-to-backend hop uses the HTTPS origin $($settings.backendOrigin)."
}
} finally {
    # Request payloads include the origin-verify secret; never leave them on disk.
    Remove-Item -LiteralPath $temporaryDirectory -Recurse -Force -ErrorAction SilentlyContinue
}
