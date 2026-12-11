# Vendor and integration inventory

| Vendor | Purpose | Data/permissions | Environment | Owner | Last review |
| --- | --- | --- | --- | --- | --- |
| AWS / Cognito / RDS / S3 / Elastic Beanstalk | Hosting, auth, database, private imports | Auth claims, encrypted financial records, operational logs | Production | John Stewart | 2026-11-06 technical review; contractual review pending |
| Google | Optional "Continue with Google" sign-in, federated through Cognito | Name, email, profile picture, Google account ID (OpenID Connect scopes `openid email profile`); no Google password or other Google data. OAuth client secret in Secrets Manager (`google-oauth`); redirect URIs for `auth.emeraldworkspace.com` and the Cognito prefix domain | Production | John Stewart | 2026-11-18 technical review; brand verification and contractual review pending |
| Resend | Account email (Cognito sign-up, password-reset and, since 2026-12-11, multi-factor sign-in codes via the `midas-cognito-email-sender` Lambda) and user-requested portfolio summary emails | Recipient email, one-time codes, summary totals (no account names or numbers, holdings, or transactions). Send-only API key in Secrets Manager (`resend-api-key`); sending domain `emeraldworkspace.com` (DKIM, SPF on `send.`) | Production | John Stewart | 2026-11-28 technical review; 2026-12-11 sign-in codes added (free plan: 100 emails a day, 3,000 a month; upgrade when reached); contractual/DPA review pending |
| Plaid | User-authorized account and transaction data | Products configured in the app; no money movement | Sandbox/production as configured | John Stewart | 2026-11-06 dashboard review; contractual review pending |
| Stripe | Subscription billing and plan status | Billing identifiers and subscription state | Test/production as configured | John Stewart | 2026-11-06 technical review; contractual review pending |
| OpenAI | Optional portfolio explanations, only when the user asks Emerald AI | Portfolio totals, up to 30 holdings, and at most 2,500 transactions from the last 12 months (date, account name, category, amount, description); no credentials, tokens, or account numbers. Requests set `store: false`; data-sharing for training is off. May include Plaid-sourced data, so OpenAI is a subprocessor for Plaid data | As configured | John Stewart | 2026-11-15 minimization and storage review; confirm with Plaid that this subprocessor use is within the approved use case |

The policy owner must verify contracts, retention/deletion terms, security contacts,
and incident-notice paths before marking a vendor review complete.
