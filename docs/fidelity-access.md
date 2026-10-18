# Fidelity Access Implementation Notes

This app should never store a Fidelity username or password.

## Current Provider Boundary

The app models Fidelity Access as an application port:

- `FidelityAccessProvider`
- `IntegrationRepository`
- normalized DTOs for accounts, securities, holdings, and transactions

The first concrete adapter is `PlaidFidelityAccessProvider`. Plaid is intentionally isolated in `backend/app/infrastructure/fidelity`, so replacing it later does not require changes to the portfolio domain.

## Token Storage

Provider access tokens are encrypted before they are stored in PostgreSQL. Set `APP_SECRET_KEY` in `.env` to a long random value before linking real accounts. Rotating that key later will require reauthorizing the connection unless a migration strategy is added.

## Sync Flow

1. `POST /api/integrations/fidelity/link-token`
2. Frontend opens Plaid Link.
3. `POST /api/integrations/fidelity/exchange-public-token`
4. Access token is encrypted and stored.
5. `POST /api/integrations/fidelity/sync`
6. Holdings and transactions are normalized into local tables.

## Next Hardening Items

- Add audit logging for sync runs.
- Store raw provider payload checksums for reconciliation without keeping sensitive payloads.
- Add a dedicated secret manager before any cloud deployment.
- Add reauthorization handling for expired or revoked provider items.
