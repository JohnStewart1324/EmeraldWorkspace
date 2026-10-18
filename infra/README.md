# Infrastructure

Local infrastructure is intentionally small:

- PostgreSQL runs from `docker-compose.yml`.
- Alembic owns schema migrations in `backend/alembic`.
- Secrets live in `.env`, never in source control.

Start the database:

```powershell
docker compose up -d postgres
```

Apply migrations:

```powershell
cd backend
alembic upgrade head
```
