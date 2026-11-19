# Emerald Workspace Security Operations

This runbook turns `docs/information-security-policy.md` into repeatable operating
evidence. It is intentionally written for a small team: automated checks produce
the technical evidence, while the policy owner records the human decisions and
approvals.

## Control ownership

| Control | Evidence | Owner | Cadence |
| --- | --- | --- | --- |
| Production access review | `docs/security-evidence/access-review-YYYY-MM-DD.md` | Policy owner | Quarterly |
| Secret inventory and Git scan | Secret Manager inventory plus CI `secret-scan` result | Engineering | Each release and quarterly |
| Dependency review | CI `dependency-audit` result and remediation issue | Engineering | Monthly and quarterly review |
| Database backup/restore | RDS backup configuration and restore-test record | Policy owner / AWS operator | Backup daily; restore annually |
| Incident response | `docs/security-evidence/incidents.md` | Incident coordinator | Every incident |
| Monitoring and alerts | `docs/security-evidence/monitoring.md` | Engineering | Quarterly |
| Vendor review | `docs/security-evidence/vendors.md` | Policy owner | Quarterly and before scope changes |
| Policy approval | `docs/security-evidence/policy-review-YYYY-MM-DD.md` | Policy owner | Annually |
| Vulnerability scanning | CI `dependency-audit`, `secret-scan`; Dependabot pull requests | Engineering | Every PR/push and weekly |
| Patching within SLA | Finding log in `docs/security-evidence/dependency-review-YYYY-MM-DD.md` | Engineering | Per policy SLA (7/30/90/180 days) |
| End-of-life software | `infra/runtime-inventory.json` and CI `end-of-life-check` | Engineering | Weekly check; quarterly review |
| Offboarding / access changes | Access-review evidence entry | Policy owner | Same day as the change |
| Consent tracking | `consent_records` table; user-visible consent history | Engineering | Continuous; reviewed quarterly |

## Release security gate

Before deploying a backend or frontend change that touches authentication,
authorization, financial data, integrations, infrastructure, or deployment:

1. Review the diff for secrets, credentials, private financial data, unsafe logs,
   and ownership-scope changes.
2. Run the backend tests and frontend tests/build.
3. Run the dependency and secret checks from `.github/workflows/security.yml` (or
   their equivalent locally).
4. Confirm database migrations are backward-aware and that the production RDS
   backup configuration is healthy.
5. Deploy through the approved script, record the release identifier, and verify
   `/health`, `/ready`, authentication, and one representative user flow.
6. Record rollback steps and the live verification result in the release notes or
   deployment record.

## Quarterly access review

The policy owner exports the current Cognito user list and the AWS production
access list, then records for each person: identity, role, reason for access,
last review date, required MFA status, and removal decision. Remove access that
is no longer required, rotate credentials when access is removed, and attach the
reviewer's approval to the dated evidence file. The application admin route is
restricted to the configured administrator email and is not a substitute for an
AWS/IAM access review.

For every person, confirm MFA is enabled on: the AWS project sign-in, Plaid
Dashboard, Stripe Dashboard, GitHub, and the recovery email account. Record
"MFA confirmed" or the remediation in the evidence file.

## Offboarding and access changes

Run this the same day a team member leaves, changes role, or no longer needs
access. Record each step, with date, in the access-review evidence.

1. **AWS:** remove the person from the AWS project in AWS Settings (or reduce
   their role). This revokes console and CLI access centrally; there are no IAM
   users or long-lived access keys to clean up.
2. **Vendor consoles:** remove or downgrade their seats in Plaid Dashboard,
   Stripe Dashboard, GitHub (repository and organization), and any email or
   DNS provider.
3. **Application admin:** remove their email from the administrator setting if
   present, and disable their Cognito user if it was an internal account.
4. **Secrets:** rotate any secret they could have read (Secrets Manager values,
   Plaid/Stripe keys, origin-verification secret) if they had production access.
5. **Verify:** confirm they can no longer sign in to each system, then record the
   change.

## End-of-life software review

CI runs `scripts/check-eol.py` weekly against `infra/runtime-inventory.json` and
fails on end-of-life software. Each quarter, and whenever a runtime, database
engine, or Elastic Beanstalk platform changes, update the inventory from the live
environment (Elastic Beanstalk platform version, RDS engine version) and plan
upgrades for anything within 120 days of end of life.

## Secret inventory review

The production secret inventory is maintained in AWS Secrets Manager. At minimum,
review the RDS credential, application encryption key, Plaid credentials, Stripe
secret/webhook secret, and OpenAI key. Confirm that production values are not in
Git, frontend build output, source maps, logs, screenshots, or public S3 objects.
If exposure is suspected: stop distribution, revoke/rotate the secret, preserve
the request/deployment evidence, and open an incident record.

## Backup and restore test

1. Verify the production RDS instance has automated backups, encryption at rest,
   a documented retention period, and a recent successful automated backup.
2. Restore a snapshot or point-in-time copy into an isolated, access-controlled
   test instance in the selected Region. Never restore over production for a test.
3. Confirm migrations can reach the expected schema and that representative rows
   exist without exporting sensitive data into tickets or local workstations.
4. Record start/end time, snapshot/PITR identifier, schema result, data-integrity
   result, cleanup time, and reviewer in
   `docs/security-evidence/restore-test-YYYY-MM-DD.md`.
5. Delete the isolated test instance and any temporary exports after verification.

### Current production limitation

The production RDS instance is encrypted, private, single-AZ (Multi-AZ was turned off on
2026-11-18 to halve cost before launch; re-enable it when downtime of up to about an hour
during a hardware failure is no longer acceptable), deletion-protected,
and has automated backups enabled. Its retention is currently 1 day because the
AWS project is subject to a Free Tier restriction that rejected a 7-day setting.
Increasing retention requires the project owner to upgrade the AWS plan or accept
the associated billing change. Until then, the backup-retention control is
partially implemented and the policy owner should treat a longer recovery window
as an open risk.

## Incident response quick reference

Use `docs/security-evidence/incidents.md` for the incident log. Record facts, not
speculation. Contain first (revoke tokens/keys, disable access, isolate the
deployment), preserve relevant CloudWatch/EB/deployment evidence, assess scope,
and document notification decisions. The policy owner is the default coordinator;
the notification channel and legal contacts must be filled in by the owner before
the policy is considered fully operationalized.

## Vendor and integration review

Maintain `docs/security-evidence/vendors.md` for AWS, Cognito, Plaid, Stripe,
OpenAI, email delivery, and any future provider. For every vendor record purpose,
data categories, environment, credentials/permissions, retention/deletion terms,
security contact, incident-notice path, and last review. Do not add a production
product or permission merely because it is available in a dashboard; document the
feature need and least-privilege scope first.

## Evidence status

Technical safeguards are implemented in code and deployment configuration, but
the following require a human owner to complete: named incident channel/legal
contacts, quarterly access sign-off, annual restore test, vendor contractual
review, security training records, and annual policy approval.
