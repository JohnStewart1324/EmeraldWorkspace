# Emerald Workspace Information Security Policy

**Owner:** Emerald Workspace
**Policy owner:** John Stewart
**Effective date:** 2026-11-06
**Last revised:** 2026-12-11 (emailed one-time sign-in codes and remembered devices replace authenticator apps; earlier: 2026-11-18 Google sign-in, passkeys, custom sign-in domain, plan enforcement, pre-release snapshots)
**Review cycle:** At least annually and after a material security, infrastructure, or product change
**Classification:** Internal

## 1. Purpose and scope

This policy establishes the safeguards and operating procedures used to protect Emerald Workspace, its users, and the sensitive financial information processed by the service. It applies to the hosted web application, API, databases, storage, authentication systems, development environments, code repositories, deployment systems, and any team member or service provider with access to them.

Emerald Workspace is a personal-finance organization and insights product. It does not make lending decisions, provide a credit score, or move money on a user's behalf.

## 2. Security responsibilities

The policy owner is responsible for approving this policy, assigning remediation work, reviewing security events, and ensuring the annual review occurs.

Team members and contractors must:

- Use only their own credentials and keep authentication factors confidential.
- Use least-privilege access and request removal of access that is no longer needed.
- Avoid storing financial data, credentials, tokens, or secrets in source control, logs, screenshots, or unsecured personal storage.
- Report suspected security incidents, unauthorized access, lost devices, exposed credentials, or suspicious messages immediately.
- Complete security and privacy training appropriate to their responsibilities before receiving production access.

Vendors and integration providers must be approved before processing production data and must be limited to the data and permissions required for the documented feature.

## 3. Access control and authentication

- Production access requires an individual account; shared accounts are prohibited.
- Access is granted according to job responsibility and least privilege.
- **Centralized identity.** Consumer accounts are managed in Amazon Cognito. Team access to AWS is granted only as an invited project team member through AWS Settings (no IAM users or long-lived access keys). Third-party consoles holding consumer data (Plaid, Stripe, GitHub) use individual accounts.
- **Multi-factor authentication, consumers.** The consumer application where Plaid Link is deployed requires multi-factor sign-in through Cognito (MFA `ON`): a password plus a 6-digit one-time code emailed to the account's verified address, or a passkey (WebAuthn, relying party `emeraldworkspace.com`, user verification required, so the passkey counts as MFA). Biometric data never leaves the user's device; Cognito stores only the public-key credential. Authenticator apps (TOTP) are turned off.
- **Emailed codes and remembered devices.** Cognito asks for the emailed code when a password sign-in comes from a device it does not remember. After the code is entered, Cognito device tracking remembers that browser (`ChallengeRequiredOnNewDevice: true`, devices always remembered), so later sign-ins there need only the password; the device key in the browser cannot sign anyone in without the password. Codes expire after 3 minutes. Cognito encrypts each code with the KMS key `alias/midas-cognito-email-sender` and hands it to the custom email sender Lambda `midas-cognito-email-sender`, which delivers it through Resend and never logs codes or addresses. Cognito's email configuration names the verified SES domain only because Cognito requires it for email MFA; SES does not send the codes. The trade-off, accepted on 2026-12-11 to reduce sign-up friction: an attacker who controls a user's email inbox and knows the password can sign in from a new device. Configured by `scripts/configure_email_mfa.py` (which can revert to authenticator apps).
- **Federated sign-in.** "Continue with Google" is federated through Cognito. A first Google sign-in is linked only to an existing account with the same verified email, and sign-ups that would duplicate an existing email are rejected (pre sign-up Lambda). The Google OAuth client secret is held in AWS Secrets Manager.
- **Sign-in domain.** Cognito managed login is served at `auth.emeraldworkspace.com` with an ACM certificate (issued in us-east-1, as Cognito requires) validated through Route 53 DNS. The validation record must not be removed, or the certificate cannot renew. The Cognito prefix domain remains attached as a fallback.
- **Multi-factor authentication, internal systems.** MFA is required on every account that can access systems storing or processing consumer data: the AWS project sign-in, Plaid Dashboard, Stripe Dashboard, GitHub, and the email account used for account recovery. MFA status is confirmed in each quarterly access review.
- Financial API routes require a valid authenticated token and fail closed when authentication is missing or invalid.
- User data access is scoped to the authenticated owner. Administrative access is restricted to authorized administrators and is reviewed at least quarterly.
- **Access changes and de-provisioning.** When a team member leaves or changes role, access is removed or reduced the same day by following the offboarding procedure in `docs/security-operations.md`. Removing a team member from the AWS project revokes their AWS access centrally; vendor console seats are removed in the same procedure and the change is recorded in the access-review evidence.
- **Periodic access reviews.** All production, console, and administrator access, including MFA status, is reviewed at least quarterly and recorded in `docs/security-evidence/access-review-YYYY-MM-DD.md`.
- Credentials, signing keys, API keys, database passwords, and deployment secrets must be stored in an approved secret manager or protected environment configuration, never in Git.
- **Tokens and certificates.** Authentication uses short-lived, signed Cognito JWTs validated against Cognito's published keys on every request. Provider access tokens are encrypted at rest. Public endpoints use certificates issued by AWS Certificate Manager.
- **Abuse limits.** Sensitive endpoints (data export, report email) are rate-limited per user, uploads are size- and type-checked, and parsed imports and sign-in inputs are validated before use.
- **Plan entitlements.** Plan limits (accounts, monthly statement imports, AI usage, goals, emailed reports, Plaid linking) are enforced by the server from the stored subscription, not by the browser. Background Plaid syncs check the owner's current plan before running.
- **Zero trust.** No request is trusted because of its network location: every financial API request is authenticated and authorized individually, the origin rejects requests that do not arrive through the API gateway (shared origin-verification secret), data access is scoped per user in the database session, and services run with least-privilege roles.

## 4. Data protection and privacy

- Financial records, uploaded statements, provider tokens, and personal identifiers are treated as confidential.
- Client-to-gateway and gateway-to-origin production traffic use HTTPS/TLS 1.2 or better. TLS terminates at the Elastic Beanstalk load balancer before traffic is forwarded to the private application listener. Production storage and databases must use encryption at rest provided by the hosting platform or an approved encryption mechanism.
- Provider credentials and access tokens must be encrypted before persistence and must never be returned to the frontend.
- Logs must exclude access tokens, full account numbers, statement contents, and other unnecessary financial details. The current API emits redacted request records with correlation IDs; AWS alert ownership and retention are maintained separately as operational evidence.
- Uploaded source statements and exported financial data must remain private and must not be published as website assets.
- Data is collected and retained only for documented product functions, legal obligations, security, support, and user-requested exports.
- Users may request export or deletion of their data through the supported account controls. Deletion must include associated financial records, stored source files, and plan usage counts, subject to documented backup-retention limits. Closing the Cognito sign-in account is handled on request after identity verification.
- Browser storage holds sign-in tokens only in session storage. The installed app's service worker caches only same-origin app files, never API data or tokens.
- **Consent.** Consent is obtained before data is collected and is tracked in an append-only consent log (`consent_records`): document or purpose, version, granted or withdrawn, source, and time. Users accept the current Terms of Service and Privacy Policy in the application, and a new version requires fresh acceptance. Plaid data-sharing consent is recorded by the server when a user completes Plaid Link and when a connection is removed. Users can view their consent history under Data & Privacy, and it is included in data exports.

## 5. Vulnerability and change management

- Dependencies, base images, runtimes, and deployment platforms are reviewed regularly and updated according to risk.
- **Vulnerability scanning.** Python and npm dependencies are scanned (pip-audit, npm audit) and the repository is scanned for secrets (Gitleaks) on every pull request, every push to `main`, and weekly on a schedule. Dependabot opens update and security pull requests weekly.
- **Patching SLA.** Identified vulnerabilities affecting production are remediated, or covered by a documented compensating control and exception, within these deadlines from identification:

  | Severity (CVSS) | Remediation deadline |
  | --- | --- |
  | Critical (9.0–10.0) | 7 days |
  | High (7.0–8.9) | 30 days |
  | Medium (4.0–6.9) | 90 days |
  | Low (0.1–3.9) | 180 days, or next scheduled update |

  Each finding is tracked with its identification date, severity, owner, and resolution date in the dependency-review evidence.
- **End-of-life (EOL) software.** Software in production and the build chain (language runtimes, database engine, hosting platform, desktop runtime) is listed in `infra/runtime-inventory.json`. An automated check (`scripts/check-eol.py`, run weekly in CI) compares it with published end-of-life dates, fails on EOL software, and warns 120 days in advance. EOL software must be upgraded before its end-of-life date; if that is impossible, an exception with compensating controls and an upgrade date is required. The inventory is reviewed quarterly.
- Changes to authentication, authorization, financial-data handling, integrations, infrastructure, or deployment scripts require code review and automated tests before release.
- Production changes must be deployed through the approved deployment workflow and verified using health checks and a live smoke test.
- Security-sensitive changes must include a rollback plan and must not bypass database backup or migration safeguards.
- A dependency, infrastructure, and security review is performed at least quarterly and after a material incident.

## 6. Incident response

Security incidents include suspected unauthorized access, credential exposure, data loss, malware, service compromise, accidental public disclosure, or a material security control failure.

The response procedure is:

1. Record the time, reporter, affected systems, observed facts, and immediate risk.
2. Contain the incident by revoking credentials, disabling affected access, isolating resources, or stopping the affected deployment as appropriate.
3. Preserve relevant logs, deployment records, and other evidence without unnecessarily copying sensitive financial data.
4. Assess affected users, records, vendors, and legal or contractual notification requirements.
5. Notify affected parties and authorities when required by applicable law or agreement.
6. Eradicate the cause, restore from a known-good state, and verify system integrity.
7. Document root cause, impact, actions, and preventive improvements in a post-incident review.

The policy owner is the incident coordinator unless another coordinator is explicitly assigned. Suspected incidents should be reported through the project's designated private support or administrative channel.

## 7. Backups, availability, and recovery

- Production databases and durable financial-data storage must have automated backups enabled.
- Backups must be access-controlled, encrypted, monitored, and stored separately from the primary runtime where practical.
- Backup and restore jobs must be monitored for failure.
- Restore testing must occur at least annually and after a material change to the database or storage design.
- Recovery objectives must be documented for the hosted service. Until formally measured, the target is to restore critical service and preserve user financial data before noncritical features.
- Database migrations must be backward-aware where practical and must be tested before production deployment.
- No deployment may knowingly replace or discard a persistent database without a verified backup and a documented recovery path.
- A manual, encrypted RDS snapshot is taken before every backend release, named `midas-postgres-pre-<release>-<time>`. A daily Lambda (`midas-rds-snapshot-cleanup`, set up by `scripts/configure_snapshot_cleanup.py`) deletes those older than 30 days while always keeping the five most recent; its role can delete only snapshots named `midas-postgres-pre*`. Snapshots with any other name are kept until deleted by hand. This retention is disclosed in the Privacy Policy.

## 8. Monitoring and risk review

- Authentication failures, administrative actions, deployment events, service health, database health, backup failures, and security-relevant errors must be monitored at an appropriate level of detail.
- Monitoring data must not contain unnecessary sensitive financial information.
- Alerts must have an owner and a documented response expectation.
- The policy owner reviews security risks, access lists, open vulnerabilities, backup status, incidents, and vendor/integration changes at least quarterly.
- Material risks are tracked with an owner, severity, due date, mitigation, and current status.

## 9. Third-party and integration security

- Plaid, AWS, Google (sign-in only), payment providers, email providers, and other vendors are used only for documented features and approved environments.
- Requested integration products and permissions must be limited to the application's stated use case.
- Vendor access, security notices, product changes, and incidents are reviewed when they could affect user data or availability.
- Production integration credentials are separate from development and sandbox credentials.

## 10. Exceptions and enforcement

Exceptions require written approval from the policy owner, a reason, affected systems, compensating controls, an expiration date, and a remediation owner.

Violations may result in access suspension, credential rotation, removal of production access, vendor review, or other corrective action. This policy does not replace applicable law, contracts, privacy notices, or incident-notification obligations.

## 11. Operationalization checklist

This document is the policy baseline. The following evidence must be maintained for it to be truthfully described as operationalized:

- [x] Current production access list and quarterly access review record — see `docs/security-evidence/access-review-2026-11-06.md`; all accounts are preserved pending the next review.
- [x] Secret inventory and confirmation that secrets are not committed to Git — see `docs/security-evidence/secret-inventory-2026-11-06.md` and CI secret scanning.
- [x] Dependency and vulnerability review record — see `docs/security-evidence/dependency-review-2026-11-06.md`.
- [x] Backup configuration and risk decision — see `docs/security-evidence/backup-review-2026-11-06.md`; 1-day retention and the untested restore risk are explicitly accepted for the current review period.
- [x] Incident log and incident-response contact/channel — see `docs/security-evidence/incidents.md`; policy owner email is the designated private contact.
- [x] Monitoring and alert ownership list — see `docs/security-evidence/monitoring.md`.
- [x] Vendor/integration inventory and technical review — contractual/retention review remains open in `docs/security-evidence/vendors.md`.
- [x] Annual policy review approval — approved by John Stewart in `docs/security-evidence/policy-review-2026-11-06.md`.

The policy owner must not claim that a control is operationalized until the corresponding procedure exists and evidence of execution is available.

