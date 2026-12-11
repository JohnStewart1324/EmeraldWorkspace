# Project workflow

- The user requires AWS deployment after each completed application change. A
  successful local build is not completion: test, deploy the affected application,
  and verify the live result before reporting success.
- Frontend: run `powershell -ExecutionPolicy Bypass -File scripts/deploy-frontend.ps1`.
  It tests and builds the frontend, uploads only `frontend/dist` to the existing
  Amplify app `d75hb5221n937`, branch `main`, Region `us-east-2`, waits for success,
  and verifies the live asset references. Do not create a replacement AWS app.
- Preserve the user's existing changes, AWS project, authentication configuration,
  and imported financial data. Never upload source `.env` files, database files,
  originals of financial statements, credentials, or signing URLs as site assets.
- Before a backend deploy, take a manual RDS snapshot named
  `midas-postgres-pre-<release>-<yyyymmddhhmm>`. Snapshots with that prefix are
  deleted automatically after 30 days (newest five kept) by the
  `midas-rds-snapshot-cleanup` Lambda (`scripts/configure_snapshot_cleanup.py`);
  give a snapshot a different name to keep it indefinitely.
- For backend changes, inspect the existing Elastic Beanstalk deployment and data
  persistence first. The current deployment documentation warns that its SQLite
  database may be lost on replacement. Back up and establish safe persistence
  before any deployment that could discard user data; report a blocker if unsafe.
- If credentials expire, deployment fails, or a security/data-loss concern requires
  user input, explain the blocker. Never claim a local-only change is deployed.
- Deploy after a coherent verified change, not after each intermediate file edit.
- Production frontend requests must use the HTTPS gateway
  `https://n365mkczxj.execute-api.us-east-2.amazonaws.com`, never the Beanstalk
  origin directly. Gateway configuration is in `infra/api-gateway-config.json`;
  reconcile it with `scripts/deploy-api-gateway.ps1`. Keep Cognito JWT authorization
  on financial API routes and CORS restricted to the existing website origin.
- Since 2026-12-02 the API runs on the single-instance Beanstalk environment
  `midas-api-private` (no load balancer). The gateway reaches it privately through
  the HTTP API VPC link `midas-api-private` and Cloud Map service `midas-api`
  (`"backendConnection": "private"` in `infra/api-gateway-config.json`; IDs in
  `infra/private-origin.json`, created by `scripts/configure_private_origin.py`).
  The instance registers itself on each deploy via
  `.platform/{hooks,confighooks}/postdeploy/20_register_cloud_map.sh` when
  `CLOUD_MAP_SERVICE_ID` is set. Its security group `midas-api-instance` accepts
  port 80 only from the VPC link's group, so the instance is not reachable from the
  internet. Deploy backend versions to `midas-api-private`. The old load-balanced
  `midas-api` environment and the `api.emeraldworkspace.com` DNS record were removed
  on 2026-12-02; do not add a load balancer back without the user's approval
  (it costs about $23 a month). See `infra/README.md`.
- Cognito's sign-in, registration, and recovery screens are hosted separately from
  Amplify and use Cognito managed login (managed login version 2) at the custom
  domain `auth.emeraldworkspace.com` (`VITE_COGNITO_DOMAIN`; Google's sign-in
  screen names this domain). Its ACM certificate is in us-east-1 because Cognito
  custom domains require that; keep its DNS validation record in Route 53. The
  prefix domain `midas-589479` stays attached as a fallback, and the Google OAuth
  client lists both `/oauth2/idpresponse` addresses. The pages stack "Continue with Google" above the email form. For their
  visual branding, edit `infra/cognito/managed-login-settings.json`, run
  `scripts/deploy-cognito-theme.ps1`, and verify those live pages. The deployment
  script regenerates the 4:1 logo PNG with `scripts/build-managed-login-logo.py`
  (managed login shows it 60 px tall, up to 240 px wide) and uses the site favicons. `infra/cognito/midas-hosted-ui.css` only applies to the old
  classic hosted UI (managed login version 1) and is kept for rollback.
  Branding changes must not alter OAuth clients, password policy, or the pool tier.
- Sign-in uses Emerald's own screens at `/sign-in` and `/sign-up`
  (`frontend/src/components/AuthScreen.tsx`, `lib/passwordAuth.ts`, input checks in
  `lib/authValidation.ts`), talking to Cognito through Amplify Auth (SRP).
  `VITE_CUSTOM_SIGN_IN=true` in `frontend/.env.production` turns them on; set it to
  `false` and redeploy to fall back to the Cognito managed login pages.
- Multi-factor sign-in is an emailed 6-digit code on devices Cognito doesn't remember
  (email MFA + device tracking, set by `scripts/configure_email_mfa.py`); authenticator
  apps (TOTP) are off and removed from the app. Codes are delivered only through Resend
  by the custom email sender Lambda; Cognito's email configuration is `DEVELOPER` only
  because email MFA requires it (SES is sandboxed and sends nothing). Resend's free plan
  (100 a day) stays until that limit is reached. Remembered-device keys live in
  localStorage and token refresh passes `DeviceKey`. See `infra/README.md`.
- Face ID / passkeys: Cognito WebAuthn with relying party `emeraldworkspace.com`,
  user verification `required`, and `MULTI_FACTOR_WITH_USER_VERIFICATION` (a passkey
  counts as MFA, so MFA stays required). Sign-in policy allows `PASSWORD` and
  `WEB_AUTHN`; the app client allows `ALLOW_USER_AUTH`. Changing the relying party
  ID invalidates every registered passkey. Code: `frontend/src/lib/passkeys.ts`,
  `components/PasskeySettings.tsx`.
- Installable app (PWA): `frontend/public/site.webmanifest`, `public/sw.js` (caches
  only same-origin app files, never API data or tokens) and `lib/installApp.ts`.
  Regenerate icons with `scripts/build-favicons.py`. `sw.js` is served `no-cache`.
- Google sign-in: the Google OAuth client lives in the Secrets Manager secret
  `google-oauth` (us-east-2). `scripts/configure_google_signin.py` sets up the
  Cognito Google provider and the pre sign-up Lambda in `infra/cognito/google-link`
  that links a first Google sign-in to an existing verified account.

<!-- BEGIN AWS Agent Toolkit rules -->
# AWS Guidance for the new AWS experience

This user has signed up for the new AWS experience. This experience lets you sign into AWS using a social provider and requires the following additional context.

Where this guidance conflicts with the project's own instructions, the project's instructions take precedence.

## Context

### Terminology

- Say "project" instead of "account" — a project contains an AWS account and settings for sharing with other collaborators.
- Say "team member" instead of "IAM user" — users are invited by email, not created or federated in IAM.
- Say "AWS Settings" when referring to management tasks at https://settings.aws.com/. Users view actual resources in the AWS Management Console.
- Say "selected Region" when referring to the user's Region.

### Constraints

- Create all Regional resources in the project's selected Region, `us-east-2`.
- Do not create Lambda, API Gateway, or other Regional resources in another Region.
- Do not use Lambda@Edge, CloudFormation StackSets, cross-Region replication, multi-Region KMS keys, or cross-Region Route 53 routing.
- CloudWatch Logs and WAF resources in `us-east-1` are allowed only when required by a global resource.
- Do not assign roles to team members unless absolutely necessary.
- If AWS services suddenly return Access Denied after previously working, check the project's spend status in AWS Settings > Billing.
- Before starting AWS work, check for and follow the relevant installed AWS skill.

### Selected help level

- help_level: HIGH
- Explain each step before executing it, suggest better alternatives, flag best practices and trade-offs, and still execute the user's choice if they disagree.
<!-- END AWS Agent Toolkit rules -->
