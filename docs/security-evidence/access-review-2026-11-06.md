# Production access review — 2026-11-06

**Prepared by:** Emerald Workspace security operations
**Policy owner:** John Stewart (`johnstewart2500@gmail.com`)
**Review scope:** Cognito production user pool and AWS identity access
**Evidence source:** AWS Cognito and IAM read-only inventory in `us-east-2`

## Findings

- IAM user inventory: **0 users**.
- Cognito production users: **4 enabled, confirmed accounts**.
- The configured administrator is `johnstewart2500@gmail.com` and the admin
  route compares email addresses case-insensitively.
- One duplicate-looking Cognito identity exists with the same email differing
  only by capitalization (`johnstewart2500@gmail.com` and
  `Johnstewart2500@gmail.com`). The application deduplicates analytics display,
  but these are still separate Cognito identities and require the policy owner
  to decide whether one should be disabled or deleted.
- AWS access is through managed/team roles and service roles; no shared IAM user
  credential was found in the inventory.

## Owner decision

John Stewart confirmed that no account should be deleted or disabled at this
time. The duplicate-looking identity remains an open review item and will be
revisited during the next access review. No account was deleted or disabled.

**Owner decision:** Preserve all accounts for now
**Decision date:** 2026-11-06
**Next review due:** 2027-02-06
