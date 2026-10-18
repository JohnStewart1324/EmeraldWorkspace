# Portfolio Tracker

A local-first portfolio tracking application for a Fidelity brokerage account.

## Stack

- Frontend: React, TypeScript, Vite, Tailwind CSS
- Desktop shell: Electron
- Backend: FastAPI
- Database: PostgreSQL
- Architecture: Clean Architecture with Domain Driven Design boundaries
- Fidelity data: Fidelity Access via an approved integration provider boundary, initially modeled for Plaid Investments
- File imports: Fidelity CSV, Chase checking CSV, and Chase checking statement PDF files

## Local Development

### One-command startup

From the project root:

```powershell
powershell -ExecutionPolicy Bypass -File .\start-application.ps1
```

This script will:

- create `.env` from `.env.example` if needed
- start Docker Postgres
- create the backend virtual environment if needed
- install missing backend/frontend dependencies
- run Alembic migrations
- open one PowerShell window for the FastAPI backend
- open one PowerShell window for the Electron app

1. Copy `.env.example` to `.env` and fill in provider credentials when available.
2. Start PostgreSQL:

   ```powershell
   docker compose up -d postgres
   ```

3. Run the backend:

   ```powershell
   cd backend
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -e ".[dev]"
   uvicorn app.main:app --reload
   ```

4. Run the frontend desktop app:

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

The app does not generate demo portfolio data. If old imported rows are still visible from earlier local testing, clear them from the running app's import dialog with **Clear Local Imports**, or run:

```powershell
.\scripts\clear-local-imports.ps1
```
