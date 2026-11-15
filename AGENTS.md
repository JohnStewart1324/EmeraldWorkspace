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
- The gateway reaches the origin over HTTPS at `https://api.emeraldworkspace.com`
  (ACM certificate). The origin's Classic Load Balancer accepts HTTPS only (port 80
  disabled) with TLS 1.2 or newer, then forwards to the instance over private HTTP
  inside the VPC. These listener and TLS settings live in the Beanstalk option
  settings (`aws:elb:listener:443`, `aws:elb:listener:80`, `aws:elb:policies:tls12`);
  change them there, never directly on the load balancer. See `infra/README.md`.
- Cognito's sign-in, registration, and recovery screens are hosted separately from
  Amplify. For their visual branding, edit `infra/cognito/midas-hosted-ui.css`, run
  `scripts/deploy-cognito-theme.ps1`, and verify those live pages. The deployment
  script regenerates the crown/wordmark PNG with `scripts/build-cognito-logo.ps1`.
  Branding changes must not alter OAuth clients, password policy, or the pool tier.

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
