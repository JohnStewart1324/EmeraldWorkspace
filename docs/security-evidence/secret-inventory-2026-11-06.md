# Production secret inventory review — 2026-11-06

This record contains secret metadata only. It intentionally contains no secret
values, tokens, passwords, or signing URLs.

| Secret purpose | Store | Rotation/status |
| --- | --- | --- |
| RDS database credential | AWS Secrets Manager | Automatic rotation enabled every 7 days; recently rotated |
| Application encryption key | AWS Secrets Manager | Current version present; rotation schedule requires owner decision |
| Plaid production credentials | AWS Secrets Manager | Current version present; rotate through Plaid Dashboard if exposure is suspected |
| Plaid Sandbox credentials | AWS Secrets Manager | Sandbox-only current version |
| Stripe live API key | AWS Secrets Manager | Current version present; rotation procedure is documented |
| Stripe webhook signing secret | AWS Secrets Manager | Current and previous versions present |
| OpenAI production API key | AWS Secrets Manager | Current version present; rotation schedule requires owner decision |

The repository and frontend build are not intended to contain production secret
values. CI secret scanning is configured in `.github/workflows/security.yml`.

**Review result:** Inventory completed; owner review of rotation cadence remains
open for non-RDS secrets.
