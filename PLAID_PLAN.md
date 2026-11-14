## Goal

Display the latest appropriate Plaid investment value in the Value tab: the
most recent settled close for non-fluctuating holdings and the latest available
intraday value for fluctuating holdings such as stocks and ETFs.
(workflow_id: wf_9cb2a341733a01cc)

## Scope

- Products: Investments only — the Value tab needs brokerage holdings and
  Plaid-provided security pricing.
- Platform: web/TypeScript frontend with Python backend Plaid adapter.
- Environment: sandbox until acceptance passes

Rejected alternatives: Transactions, Auth, Balance, and Liabilities are not
needed for this value-selection change and would add consent or coverage/cost
tradeoffs.

## Human tasks

| Task | Why it matters | Where | State |
|------|----------------|-------|-------|
| Confirm Investments production access and institution entitlements | Production access is separate from Sandbox and Fidelity access can be institution-gated | https://dashboard.plaid.com/developers/products | verified |

## Implementation checklist

- [x] Inspect Plaid Investments entitlement and existing holdings sync.
- [x] Select close prices for non-fluctuating securities and current
  institution prices for fluctuating securities when available today.
- [x] Ensure Plaid Today gains use refreshed quote/previous-close data instead
  of stale stored imported gains.
- [ ] Run backend/frontend tests and deploy the affected application.
- [ ] Verify the live Value tab and Plaid acceptance checklist.

## Acceptance

- Round 2: PASS — Plaid acceptance checklist reported all items passed or not
  applicable. Backend and frontend tests/builds passed; production Beanstalk
  and gateway checks passed.
- Round 3: Today-column correction deployed as
  `v0.5.55-plaid-today-20261110`; 154 backend tests passed, Beanstalk was
  Ready/Green, and the production gateway health check returned 200.
- Round 4: Mutual-fund NAV correction deployed as
  `v0.5.56-plaid-mutual-today-20261110`; 155 backend tests passed, Beanstalk
  was Ready/Green, and the production gateway health check returned 200.

## Maintenance

This integration is maintained with the Plaid MCP; this file is its durable
state. Agents working in this repository: consult build_guidance before
modifying any Plaid-touching code, and re-run build_check_acceptance before
reporting such a change as working.

## How to test

### Plaid investment value selection

1. Run `backend/.venv/Scripts/python.exe -m pytest backend/app/tests -q` and
   confirm the suite passes.
2. In the signed-in production app, choose Refresh/Sync for the linked
   investment account and wait for the refresh notice to complete.
3. Open the Value tab and confirm stocks/ETFs use the latest Plaid institution
   price available today, while mutual funds, fixed income, and cash use the
   latest settled close or broker value available.
4. For a Plaid Sandbox-only end-to-end Link check, use username `user_good` and
   password `pass_good`; after linking, sync holdings and confirm the Value
   column renders without exposing any Plaid token.

## Decisions made

Integration-surface choices confirmed with the developer:

- Investments-only scope, confirmed by the developer.
- Existing `/investments/holdings/get` sync remains the source; no new Plaid
  endpoint or Link surface is introduced.

## Open questions

- Current workflow `wf_71a4ce29216dea91`: US PFM scope uses Transactions for
  activity, with Investments and Liabilities consented as add-ons. The
  activity request is bounded to 730 days. The investment historical-value
  curve uses only persisted investment activity and actual market closes; it
  does not backfill unsupported dates.
- The production Item must emit its historical investment update after the
  sync; the webhook handler now triggers the same item sync for that event.
