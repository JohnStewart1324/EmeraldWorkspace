# Midas

A portfolio tracking application for brokerage and checking accounts (Fidelity, Chase, and OFX/QFX exports). Runs as a local desktop app or a hosted website.

## Stack

- Frontend: React, TypeScript, Vite, Tailwind CSS
- Desktop shell: Electron (optional)
- Backend: FastAPI
- Database: embedded SQLite by default; PostgreSQL for hosted/dev
- Object storage: local filesystem or private S3 for durable import source files
- Architecture: layered + Domain Driven Design (see [docs/architecture.md](docs/architecture.md))
- Fidelity data: Fidelity Access via an approved integration provider boundary, initially modeled for Plaid Investments
- File imports: Fidelity and Chase CSV/PDF, common CSV layouts from Schwab, Vanguard, E*TRADE,
  Bank of America, Wells Fargo, and Capital One, plus banking OFX/QFX files

## How imports persist

Uploaded CSV/PDF/OFX files are stored once (local object store or S3). Parsed accounts, holdings, and transactions are saved in the database under your user `owner_id`. Signing in again restores your portfolio without re-uploading; the import library supports retry from the saved source file.

## Local Development

### One-command startup

From the project root:

```powershell
powershell -ExecutionPolicy Bypass -File .\start-application.ps1
```

This script will:

- create `.env` from `.env.example` if needed
- create the backend virtual environment if needed
- install missing backend/frontend dependencies
- initialize the embedded SQLite database
- open one PowerShell window for the FastAPI backend
- open one PowerShell window for the Electron app

1. Copy `.env.example` to `.env` if the startup script has not already created it.
2. Run the backend:

   ```powershell
   cd backend
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -e ".[dev]"
   uvicorn app.main:app --reload
   ```

3. Run the frontend desktop app:

   ```powershell
   cd frontend
   npm install
   npm run electron:dev
   ```

## Fidelity Access Notes

Fidelity Access is the preferred authorization model because it avoids storing Fidelity usernames and passwords. The app keeps Fidelity-specific logic behind a provider interface so the domain model does not depend on Plaid, Fidelity, or any future data vendor.

The first implementation path is:

1. Create an account link token through the backend.
2. Use Plaid Link in the frontend to authorize Fidelity Access.
3. Exchange the public token in the backend.
4. Sync holdings, securities, balances, and investment transactions into the PostgreSQL domain tables.

## Local Import Data

The app creates `Documents\Midas\Imports` on first run and continuously watches it. Add supported files there and the app will import them automatically, record duplicates, and show errors in the Import Inbox. The app does not monitor the Downloads folder.

The app does not generate demo portfolio data. If old imported rows are still visible from earlier local testing, clear them from the running app's import dialog with **Clear Local Imports**, or run:

```powershell
.\scripts\clear-local-imports.ps1
```

## Import recovery and user isolation

Failed or interrupted imports can be retried from the Import Inbox. Repeated,
identical purchases in a Chase statement remain separate transactions; reimporting
the same statement is idempotent. Unrecognized PDF formats still show an error.

Every financial record, provider connection, and import-ledger entry has an owner.
API database sessions scope reads, aggregates, updates, and deletes to that owner.
Cross-user record references are rejected, and identical bank identifiers may be
imported independently by different users. Hosted uploads use separate user folders;
hosted users cannot configure server directories or integration credentials.

Local desktop use remains a single-user mode (`AUTH_MODE=local`) restricted to
loopback. Existing SQLite databases are backed up before the ownership upgrade;
existing records stay assigned to the local desktop user, not to a hosted account.
For PostgreSQL, run `alembic upgrade head` from `backend` before starting the server.
Runtime data, uploaded financial files, and database backups are excluded from Git.

Before hosting on AWS:

1. Configure a Cognito user pool/app client and set `APP_ENV=production`,
   `AUTH_MODE=oidc`, `OIDC_ISSUER` to the user pool issuer URL, and `OIDC_AUDIENCE`
   to the app client ID. The API verifies RS256 signatures, issuer, audience, and
   expiry against the issuer's trusted JWKS endpoint. Missing/invalid tokens fail closed.
2. Wire the website's sign-in flow to `setIdentityTokenProvider` in
   `frontend/src/lib/api.ts`, returning a current Cognito ID token. The login UI
   and AWS resources are not provisioned by these backend isolation changes.
3. Configure HTTPS, `VITE_API_BASE_URL`, exact allowed `CORS_ORIGINS`, a production
   database, private durable upload storage, backups, and upload/request limits.
   Hosted folder watching is disabled. Current uploads use server-local user
   folders; moving them to private S3 is a separate deployment step.

Never expose local authentication mode publicly. Local history is not automatically
assigned to the first signed-in user; moving it requires an explicit migration.

## Windows Package

Build a portable executable and an installer:

```powershell
.\scripts\package-windows.ps1
```

Artifacts are written to `frontend\dist-electron`. Pushing a version tag such as `v0.2.0` runs the included GitHub Actions workflow and creates a GitHub Release containing the Windows artifacts.
