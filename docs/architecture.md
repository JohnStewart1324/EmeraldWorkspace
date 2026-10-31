# Midas architecture

Midas uses a **layered + Domain-Driven Design** layout.

## Layers

| Layer | Path | Responsibility |
| --- | --- | --- |
| Domain | `backend/app/domain/` | Entities, value objects, repository *ports* (protocols). No FastAPI/SQLAlchemy. |
| Application | `backend/app/application/` | Use cases / application services. Orchestrates domain + ports. |
| Infrastructure | `backend/app/infrastructure/` | Adapters: SQLAlchemy, S3/local object storage, Plaid, Yahoo. |
| Interfaces | `backend/app/interfaces/` | HTTP API (FastAPI routes, schemas), delivery adapters. |
| Core | `backend/app/core/` | Cross-cutting config, auth, secrets. |

Dependency rule: **outer layers depend inward**. Domain never imports infrastructure or FastAPI.

## Bounded contexts (domain)

- **Accounts** — brokerage/checking accounts
- **Portfolio** — holdings, transactions, snapshots, allocation
- **Imports** — durable source files (`ImportSource`) and import lifecycle status

## How CSV data persists per account

1. **Parsed portfolio data** (accounts, holdings, transactions, statements) lives in the relational database, scoped by `owner_id`. Signing in again loads this data — no re-upload required.
2. **Original source files** (CSV/PDF/OFX/QFX) are stored in **object storage**:
   - Local/desktop: `MIDAS_DATA_DIR/object_store/<owner-hash>/…`
   - Hosted website: private S3 bucket (`IMPORT_STORAGE_BACKEND=s3`, `S3_IMPORT_BUCKET=…`)
3. Import metadata (hash, status, counts) is recorded in `import_files` with a `storage_key` so retries reuse the saved bytes.

Content is keyed by SHA-256 hash so identical uploads are treated as duplicates instead of re-importing.

## Website vs desktop

- Website: Cognito sign-in, upload-first import UI, no folder watcher.
- Desktop (`AUTH_MODE=local`): optional folder watch still available; files also land in the account library via the same import use case.
