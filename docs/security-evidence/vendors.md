# Vendor and integration inventory

| Vendor | Purpose | Data/permissions | Environment | Owner | Last review |
| --- | --- | --- | --- | --- | --- |
| AWS / Cognito / RDS / S3 / Elastic Beanstalk | Hosting, auth, database, private imports | Auth claims, encrypted financial records, operational logs | Production | John Stewart | 2026-11-06 technical review; contractual review pending |
| Plaid | User-authorized account and transaction data | Products configured in the app; no money movement | Sandbox/production as configured | John Stewart | 2026-11-06 dashboard review; contractual review pending |
| Stripe | Subscription billing and plan status | Billing identifiers and subscription state | Test/production as configured | John Stewart | 2026-11-06 technical review; contractual review pending |
| OpenAI | Optional portfolio explanations | Deliberately minimized portfolio facts; no credentials | As configured | John Stewart | 2026-11-06 technical review; retention review pending |

The policy owner must verify contracts, retention/deletion terms, security contacts,
and incident-notice paths before marking a vendor review complete.
