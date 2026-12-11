# Midas AWS deploy notes

## Required deployment workflow

### Cognito sign-in and registration theme

The hosted sign-in, sign-up, confirmation, and recovery screens are separate from
the Amplify website and do not inherit its CSS. Their classic hosted-UI branding
is versioned in `infra/cognito/midas-hosted-ui.css`. Deploy it with:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\deploy-cognito-theme.ps1
```

The script renders a matching crown/wordmark PNG, checks Cognito's asset-size
limits, backs up the existing branding in a temporary directory, applies the theme
to the existing Midas app client, and verifies the returned CSS/logo. It does not
change authentication, the pool pricing tier, or any users. Verify the live login,
registration, and recovery screens after deploying; CDN propagation may take a
minute. The classic service permits only its listed customizable CSS selectors.

### Amplify website

After each completed frontend change, run from the project root:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\deploy-frontend.ps1
```

This runs tests and a production build, uploads only the built website to the
existing Amplify `main` branch, waits for deployment success, and checks the live
HTML plus JavaScript/CSS against the local build. The app currently uses manual
deployments, not a Git-connected pipeline. No commit or push is required to publish.
The script uses the existing AWS login and does not modify infrastructure or the API.
If sign-in expires, refresh the AWS credentials before retrying. Never report a
local build as deployed. Backend deployments require checking the SQLite
persistence warning below before replacing any instance.

Deployed to the Free-tier AWS project in `us-east-2`.

## Durable CSV storage (hosted)

Set these on the API environment so uploads persist in the private bucket instead of the instance disk:

```
IMPORT_STORAGE_BACKEND=s3
S3_IMPORT_BUCKET=midas-uploads-midas-589479
S3_IMPORT_PREFIX=imports
AWS_REGION=us-east-2
```

Grant the EB instance role `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`, `s3:HeadObject` on the `imports/*` and `exports/*` prefixes of that bucket. Parsed portfolio rows still live in the database under each user’s `owner_id`.

### User data exports

The account **Request data export** action calls `POST /api/data-export`. The API
creates a user-scoped ZIP containing structured portfolio data and available
original import files, while intentionally excluding encrypted provider access
tokens. Hosted downloads use a 15-minute S3 presigned URL. Objects are written
under `exports/` and the bucket lifecycle rule deletes them after one day; the
short URL lifetime is the access-control boundary and the lifecycle rule is the
cleanup boundary.

## Live URLs

- Website (Amplify): https://main.d75hb5221n937.amplifyapp.com
- API (browser-facing HTTPS gateway): https://n365mkczxj.execute-api.us-east-2.amazonaws.com
- API origin (HTTPS custom origin): https://api.emeraldworkspace.com
- Cognito sign-in domain: `auth.emeraldworkspace.com` (custom domain; ACM certificate in
  us-east-1, Route 53 alias to Cognito's CloudFront). Fallback prefix domain:
  `midas-589479.auth.us-east-2.amazoncognito.com`

Resource IDs are stored in `infra/aws-deploy.env` (gitignored if you add it).

## HTTPS API gateway

The HTTP API Gateway `n365mkczxj` (`midas-https`, `us-east-2`) terminates browser
HTTPS and forwards to the Elastic Beanstalk origin over HTTPS. Reconcile its
configuration with:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\deploy-api-gateway.ps1
```

Public configuration is in `infra/api-gateway-config.json`. Financial API routes
require Cognito JWT validation at the gateway and remain protected by the backend's
existing per-user authentication. Only `/health` and CORS preflight are public.
CORS permits the exact Amplify website origin. The default stage uses 10 requests
per second with a 20-request burst. Access logs retain request IDs, route templates,
statuses and latency for seven days, without request bodies or tokens.

This is usage-based infrastructure, approved by the user; it can consume Free-plan
credits and is not guaranteed to stay free. HTTP API limits include a 30-second
integration timeout and 10-MB request payloads. Upload smaller groups of statements
if necessary. There is no application response cache at the gateway.

The current origin's Nginx request limit is smaller than the gateway limit (roughly
1 MiB including multipart overhead). The website uploads selected files sequentially,
one file per request, so a group of small statements does not trigger HTTP 413.
It reports the current file and retains completed uploads if a later request fails.
An individually oversized file still requires a smaller export or an origin-limit
change. Do not redeploy the SQLite-backed API merely to change the proxy limit
without first addressing the data-persistence warning below.

The gateway adds an `x-origin-verify` header (value in Secrets Manager:
`midas/production/origin-verify`) to every forwarded request, and the API
refuses requests without it (HTTP 403) when `ORIGIN_VERIFY_SECRET_ARN` is set on
the Elastic Beanstalk environment. Only `/health` and the two signed provider
webhooks are exempt. This keeps clients from bypassing the gateway's JWT and
rate-limit controls through `api.emeraldworkspace.com` or the Beanstalk hostname.
`scripts/deploy-api-gateway.ps1` reapplies the header on every reconcile; to
rotate, update the secret, rerun that script, then restart the environment.

### Private origin (since 2026-12-02, no load balancer)

To cut about $23 a month (load balancer plus two public IPv4 addresses), the API
runs on the single-instance environment `midas-api-private` and the gateway
reaches it privately:

    browser → HTTPS gateway n365mkczxj → VPC link midas-api-private
            → Cloud Map service midas-api → instance port 80 (nginx → app)

- `scripts/configure_private_origin.py --apply` creates the security groups
  (`midas-api-vpclink`, `midas-api-instance` with port 80 from the link only, and
  PostgreSQL access on `midas-rds-production`), the Cloud Map HTTP namespace
  `midas` and service `midas-api`, the instance-role policy
  `MidasCloudMapRegister`, and the VPC link. It writes the IDs to
  `infra/private-origin.json`.
- The instance registers itself (and removes stale entries) after every deploy
  and configuration change: `.platform/hooks/postdeploy/20_register_cloud_map.sh`
  and its `confighooks` twin, active only when the environment variable
  `CLOUD_MAP_SERVICE_ID` is set.
- The instance has an Elastic IP for outbound calls (Plaid, Stripe, OpenAI,
  Resend) but accepts no inbound internet traffic. The `x-origin-verify` header
  check stays in place.
- Inside the VPC the gateway-to-instance hop is plain HTTP over the VPC link.
- If the instance fails, Auto Scaling replaces it and the new instance registers
  itself. Deploys were already all-at-once, so the brief restart is unchanged.
- The old load-balanced environment `midas-api` and the `api.emeraldworkspace.com`
  CNAME were removed on 2026-12-02. `-Connection public` in
  `scripts/deploy-api-gateway.ps1` only works again if a public HTTPS origin is
  recreated at `backendOrigin`.

### Old load-balanced origin (removed 2026-12-02, kept for reference)

The old gateway-to-origin hop used HTTPS with the `api.emeraldworkspace.com`
certificate. The Classic Load Balancer terminated TLS and forwarded to the
application instance over its private HTTP listener.

Since 2026-11-15 the load balancer accepts **HTTPS only**. Both listeners are
defined in the Elastic Beanstalk environment's option settings, so environment
updates preserve them:

- `aws:elb:listener:443`: HTTPS, ACM certificate
  `arn:aws:acm:us-east-2:213851291197:certificate/998f8376-2d11-4f41-a494-7c34ea8c2122`,
  forwarding to instance HTTP:80.
- `aws:elb:listener:80`: `ListenerEnabled=false`. The public port-80 listener and
  its security-group rule are removed.
- `aws:elb:policies:tls12`: `SSLReferencePolicy=ELBSecurityPolicy-TLS-1-2-2017-01`
  on port 443, so the origin refuses TLS 1.0 and 1.1 (verified 2026-11-15).

Do not re-add the HTTPS listener directly on the load balancer: Beanstalk
rewrites listeners from these settings on configuration updates.

## First sign-in

1. Open the website and choose **Create an account** (Emerald's own `/sign-up` screen).
2. Enter email + password, then the verification code emailed to you.
3. Enter the 6-digit sign-in code emailed next. That browser is now remembered, so later
   sign-ins there ask only for the password (or Face ID / passkey).

## Multi-factor sign-in (emailed codes)

Since 2026-12-11 the second factor is a one-time code emailed to the verified address
when a password sign-in comes from a device Cognito doesn't remember; passkeys count as
MFA on their own. Authenticator apps (TOTP) are turned off. `scripts/configure_email_mfa.py`
shows the state and applies or reverts it (`--enable-email`, `--finish`, `--revert`).

- Pool settings: MFA `ON`, email MFA on, software token MFA off, WebAuthn unchanged,
  device tracking `ChallengeRequiredOnNewDevice: true`, `DeviceOnlyRememberedOnUserPrompt: false`.
- Delivery is Resend only. The custom email sender Lambda `midas-cognito-email-sender`
  receives every code (`CustomEmailSender_Authentication` for sign-in codes). Cognito
  refuses email MFA unless its email configuration is `DEVELOPER`, so it names the SES
  domain identity `emeraldworkspace.com`; SES (still in the sandbox) never sends while the
  custom sender is attached. Do not detach the custom sender without SES production access.
- Resend's free plan allows 100 emails a day and 3,000 a month across sign-up, reset and
  sign-in codes and report emails. Past that the Lambda fails, the alarm
  `midas-cognito-email-sender-errors` fires, and new-device sign-ins stop working: upgrade
  Resend then.
- The browser keeps Cognito's device key in localStorage (`...deviceKey`,
  `...deviceGroupKey`, `...randomPasswordKey`); token refresh sends `DeviceKey`.
  Removing a device in Cognito (or clearing site data) brings the code back.

## Notes

- Launch with AWS could not migrate this repo (FastAPI + Electron is unsupported there).
- CloudFront create was blocked until the project is verified with AWS Support; Amplify Hosting provides HTTPS instead.
- API uses the managed PostgreSQL RDS instance; the application environment does not
  hold the authoritative financial database on its local disk.
- Uploaded imports use private S3-backed storage with owner-scoped application
  access; do not publish the bucket or its objects as site assets.
- Browser-to-gateway and gateway-to-origin HTTPS are enabled. The load balancer
  terminates TLS before forwarding to the private instance listener.
