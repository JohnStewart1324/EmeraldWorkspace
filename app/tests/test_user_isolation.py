from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import Depends
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, text, update
from sqlalchemy.pool import StaticPool

from app.application.csv_import_service import CsvImportService
from app.core import authentication, local_settings
from app.core.authentication import CurrentUser, get_current_user
from app.core.config import Settings, get_settings
from app.infrastructure.database import Base
from app.infrastructure.models import AccountModel, InvestmentTransactionModel
from app.infrastructure.repositories import (
    SQLAlchemyAccountRepository,
    SQLAlchemyCsvImportRepository,
    SQLAlchemyIntegrationRepository,
    SQLAlchemyPortfolioReadRepository,
)
from app.infrastructure.user_session import UserSession
from app.interfaces.api.dependencies import get_db_session
from app.main import app

CSV = (
    "Posting Date,Description,Type,Amount,Balance,Account Number\n"
    "01/03/2026,Payroll Deposit,Credit,100.00,100.00,0000007580\n"
)

MERCHANT_CSV = (
    "Posting Date,Description,Type,Amount,Balance,Account Number\n"
    "09/04/2026,Card Purchase 09/03 Innovation Brew Works Pomona CA Card 3733,"
    "Purchase,-25.86,974.14,0000007580\n"
    "09/18/2026,Card Purchase 09/17 Innovation Brew Works Pomona CA Card 3733,"
    "Purchase,-18.50,955.64,0000007580\n"
    "09/19/2026,Card Purchase 09/18 Neighborhood Market Pomona CA Card 3733,"
    "Purchase,-12.00,943.64,0000007580\n"
)


@pytest.fixture
def engine():
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        poolclass=StaticPool,
        connect_args={"check_same_thread": False},
    )
    Base.metadata.create_all(engine)
    yield engine
    engine.dispose()


def import_for(engine, owner):
    with UserSession(engine, owner_id=owner, autoflush=False) as session:
        CsvImportService(SQLAlchemyCsvImportRepository(session)).import_files([("chase.csv", CSV)])
        return session.scalar(select(AccountModel.id))


def test_same_bank_identifiers_are_independent_and_foreign_ids_are_hidden(engine):
    alice_id = import_for(engine, "alice")
    bob_id = import_for(engine, "bob")
    assert alice_id != bob_id
    with UserSession(engine, owner_id="alice", autoflush=False) as session:
        accounts = SQLAlchemyAccountRepository(session)
        assert [row.id for row in accounts.list_accounts()] == [alice_id]
        assert [row.id for row in accounts.list_accounts_in_latest_snapshot()] == [alice_id]
        assert session.get(AccountModel, bob_id) is None
        reader = SQLAlchemyPortfolioReadRepository(session)
        assert len(reader.list_transactions()) == 1
        assert reader.list_transactions(account_id=bob_id) == []
        assert reader.list_holdings(account_id=bob_id) == []
        assert reader.list_checking_statements(account_id=bob_id) == []
        assert reader.get_snapshot(account_id=bob_id).total_market_value.amount == 0
        SQLAlchemyCsvImportRepository(session).clear_imported_data()
    with UserSession(engine, owner_id="bob") as session:
        assert session.get(AccountModel, bob_id) is not None
        assert len(SQLAlchemyPortfolioReadRepository(session).list_transactions()) == 1


def test_ai_resolves_manual_duplicate_to_plaid_account(engine):
    with UserSession(engine, owner_id="alice", autoflush=False) as session:
        plaid = AccountModel(
            provider="fidelity_access",
            provider_account_id="plaid-7580",
            name="Checking",
            mask="7580",
            account_type="checking",
            institution_name="Chase",
            currency="USD",
        )
        manual = AccountModel(
            provider="manual",
            provider_account_id="manual-7580",
            name="Checking",
            mask="7580",
            account_type="checking",
            institution_name="Chase",
            currency="USD",
        )
        session.add_all([plaid, manual])
        session.flush()

        reader = SQLAlchemyPortfolioReadRepository(session)

        assert reader.resolve_overview_account_id(manual.id) == plaid.id
        assert reader.resolve_overview_account_id(plaid.id) == plaid.id


def test_account_delete_removes_checking_children(engine):
    account_id = import_for(engine, "alice")
    with UserSession(engine, owner_id="alice", autoflush=False) as session:
        repository = SQLAlchemyAccountRepository(session)
        assert repository.delete_account(account_id) is True
        assert repository.list_accounts() == []
        assert SQLAlchemyPortfolioReadRepository(session).list_transactions() == []


def test_cannot_assign_foreign_relations_or_change_owner(engine):
    bob_id = import_for(engine, "bob")
    import_for(engine, "alice")
    with UserSession(engine, owner_id="alice", autoflush=False) as session:
        transaction = session.scalar(select(InvestmentTransactionModel))
        transaction.account_id = bob_id
        with pytest.raises(ValueError, match="Referenced record"):
            session.flush()
        session.rollback()
        account = session.scalar(select(AccountModel))
        account.owner_id = "bob"
        with pytest.raises(ValueError, match="ownership"):
            session.flush()
        session.rollback()
        with pytest.raises(ValueError, match="ownership"):
            session.execute(update(AccountModel).values(owner_id="bob"))
        with pytest.raises(ValueError, match="relations"):
            session.execute(update(InvestmentTransactionModel).values(account_id=bob_id))
        with pytest.raises(ValueError, match="Raw SQL"):
            session.execute(text("SELECT * FROM accounts"))


def test_integration_tokens_are_scoped(engine):
    for owner in ("alice", "bob"):
        with UserSession(engine, owner_id=owner) as session:
            SQLAlchemyIntegrationRepository(session).save_connection(
                "fidelity_access", "Fidelity", f"encrypted-{owner}", "same-item-id"
            )
    with UserSession(engine, owner_id="alice") as session:
        connection = SQLAlchemyIntegrationRepository(session).get_latest_active_connection(
            "fidelity_access"
        )
        assert connection.encrypted_access_token == "encrypted-alice"


@pytest.fixture
def authenticated_api(engine, monkeypatch):
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public_key = private_key.public_key()
    settings = Settings(
        app_env="production",
        auth_mode="oidc",
        oidc_issuer="https://identity.example/pool",
        oidc_audience="portfolio-web",
    )
    monkeypatch.setattr(
        authentication,
        "_jwks_client",
        lambda _: SimpleNamespace(
            get_signing_key_from_jwt=lambda _token: SimpleNamespace(key=public_key)
        ),
    )

    def database(user: CurrentUser = Depends(get_current_user)):
        with UserSession(engine, owner_id=user.owner_id, autoflush=False) as session:
            yield session

    def token(subject="alice", **changes):
        now = datetime.now(UTC)
        claims = dict(
            sub=subject,
            iss=settings.oidc_issuer,
            aud=settings.oidc_audience,
            iat=now,
            exp=now + timedelta(minutes=10),
            token_use="id",
        )
        claims.update(changes)
        return jwt.encode(claims, private_key, algorithm="RS256")

    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_db_session] = database
    client = TestClient(app, raise_server_exceptions=True)
    try:
        yield client, token, settings
    finally:
        client.close()
        app.dependency_overrides.clear()


def test_hosted_api_rejects_missing_forged_expired_and_wrong_audience_tokens(authenticated_api):
    client, token, _ = authenticated_api
    assert client.get("/api/accounts").status_code == 401
    for value in (
        "forged",
        token(exp=datetime.now(UTC) - timedelta(seconds=1)),
        token(aud="another-app"),
        token(iss="https://another-issuer.example"),
        token(token_use="access"),
    ):
        assert (
            client.get("/api/accounts", headers={"Authorization": f"Bearer {value}"}).status_code
            == 401
        )


def test_authenticated_api_hides_other_users_and_blocks_global_settings(authenticated_api, engine):
    client, token, settings = authenticated_api
    alice = authentication.verify_identity_token(token(), settings)
    bob = authentication.verify_identity_token(token("bob"), settings)
    alice_id = import_for(engine, alice.owner_id)
    bob_id = import_for(engine, bob.owner_id)
    headers = {"Authorization": f"Bearer {token()}"}
    response = client.get("/api/accounts", headers=headers)
    assert response.status_code == 200
    assert [row["id"] for row in response.json()] == [str(alice_id)]
    assert (
        client.get(f"/api/portfolio/transactions?account_id={bob_id}", headers=headers).json() == []
    )
    assert client.get("/api/settings/integrations", headers=headers).status_code == 403
    assert (
        client.put(
            "/api/import/directory",
            headers=headers,
            json={"directory_path": "C:/Users/johns/Desktop/CSVImports"},
        ).status_code
        == 403
    )
    assert client.post("/api/import/directory/run", headers=headers).status_code == 403
    assert client.delete("/api/import/data", headers=headers).status_code == 200
    with UserSession(engine, owner_id=bob.owner_id) as session:
        assert session.get(AccountModel, bob_id) is not None


def test_category_correction_updates_matching_merchant_and_survives_reimport(
    authenticated_api, engine
):
    client, token, settings = authenticated_api
    headers = {"Authorization": f"Bearer {token()}"}
    alice = authentication.verify_identity_token(token(), settings)
    with UserSession(engine, owner_id=alice.owner_id, autoflush=False) as session:
        CsvImportService(SQLAlchemyCsvImportRepository(session)).import_files(
            [("checking.csv", MERCHANT_CSV)]
        )
        transactions = SQLAlchemyPortfolioReadRepository(session).list_transactions()
        target = next(item for item in transactions if "Innovation Brew Works" in item.description)

    response = client.post(
        f"/api/portfolio/transactions/{target.id}/category",
        headers=headers,
        json={"category": "eating_out"},
    )
    assert response.status_code == 200
    assert response.json()["updated_transactions"] == 2
    assert response.json()["category"] == "eating_out"

    with UserSession(engine, owner_id=alice.owner_id, autoflush=False) as session:
        rows = SQLAlchemyPortfolioReadRepository(session).list_transactions()
        innovation_rows = [row for row in rows if "Innovation Brew Works" in row.description]
        assert {row.category for row in innovation_rows} == {"eating_out"}
        neighborhood_market = next(
            row for row in rows if "Neighborhood Market" in row.description
        )
        assert neighborhood_market.category != "eating_out"
        CsvImportService(SQLAlchemyCsvImportRepository(session)).import_files(
            [("checking-reimport.csv", MERCHANT_CSV)]
        )
        rows_after_reimport = SQLAlchemyPortfolioReadRepository(session).list_transactions()
        assert {
            row.category
            for row in rows_after_reimport
            if "Innovation Brew Works" in row.description
        } == {"eating_out"}


def test_sql_like_category_is_stored_as_data_not_executed(authenticated_api, engine):
    client, token, settings = authenticated_api
    headers = {"Authorization": f"Bearer {token()}"}
    alice = authentication.verify_identity_token(token(), settings)
    with UserSession(engine, owner_id=alice.owner_id, autoflush=False) as session:
        CsvImportService(SQLAlchemyCsvImportRepository(session)).import_files(
            [("checking-sql-like-category.csv", MERCHANT_CSV)]
        )
        target = SQLAlchemyPortfolioReadRepository(session).list_transactions()[0]

    category = "Venmo'); DROP TABLE accounts; --"
    response = client.post(
        f"/api/portfolio/transactions/{target.id}/category",
        headers=headers,
        json={"category": category},
    )
    assert response.status_code == 200
    assert response.json()["category"] == category

    with UserSession(engine, owner_id=alice.owner_id, autoflush=False) as session:
        assert session.scalar(select(AccountModel.id)) is not None
        rows = SQLAlchemyPortfolioReadRepository(session).list_transactions()
        assert any(row.category == category for row in rows)


def test_recurring_payment_category_preference_is_private_and_persistent(
    authenticated_api, engine
):
    client, token, settings = authenticated_api
    alice = authentication.verify_identity_token(token(), settings)
    bob = authentication.verify_identity_token(token("bob"), settings)
    alice_account_id = import_for(engine, alice.owner_id)
    bob_account_id = import_for(engine, bob.owner_id)
    alice_headers = {"Authorization": f"Bearer {token()}"}

    response = client.put(
        "/api/portfolio/recurring-payment-preferences",
        headers=alice_headers,
        json={
            "account_id": str(alice_account_id),
            "stream_key": "rent-payment",
            "category": "subscription",
        },
    )
    assert response.status_code == 200
    assert response.json() == {"stream_key": "rent-payment", "category": "subscription"}

    response = client.get(
        "/api/portfolio/recurring-payment-preferences",
        headers=alice_headers,
        params={"account_id": str(alice_account_id)},
    )
    assert response.status_code == 200
    assert response.json() == [{"stream_key": "rent-payment", "category": "subscription"}]

    response = client.get(
        "/api/portfolio/recurring-payment-preferences",
        headers=alice_headers,
        params={"account_id": str(bob_account_id)},
    )
    assert response.status_code == 404


def test_uploads_and_duplicate_detection_are_private_per_user(
    authenticated_api, engine, monkeypatch, tmp_path
):
    client, token, settings = authenticated_api
    monkeypatch.setattr(local_settings, "DATA_DIRECTORY", tmp_path)
    monkeypatch.setenv("MIDAS_DATA_DIR", str(tmp_path))
    from app.core.config import reload_settings

    reload_settings()
    inboxes = {}
    for subject in ("alice", "bob"):
        headers = {"Authorization": f"Bearer {token(subject)}"}
        response = client.post(
            "/api/import/csv",
            headers=headers,
            files={"files": ("chase.csv", CSV, "text/csv")},
        )
        assert response.status_code == 200
        assert response.json()["files_processed"] == 1
        inbox = client.get("/api/import/inbox", headers=headers).json()
        assert len(inbox["items"]) == 1
        assert inbox["watching"] is False
        assert inbox["directory_path"] == ""
        assert inbox["items"][0]["file_path"] == "chase.csv"
        inboxes[subject] = inbox["items"][0]["id"]
    assert inboxes["alice"] != inboxes["bob"]
    # Each owner gets an isolated object-store tree for durable source files.
    owner_dirs = list(tmp_path.glob("object_store/*"))
    assert len(owner_dirs) == 2
    assert sum(1 for path in tmp_path.rglob("*") if path.is_file()) >= 2
    headers = {"Authorization": f"Bearer {token('alice')}"}
    assert (
        client.post(f"/api/import/inbox/{inboxes['bob']}/retry", headers=headers).status_code == 404
    )
    retry_response = client.post(
        f"/api/import/inbox/{inboxes['alice']}/retry", headers=headers
    )
    assert retry_response.status_code == 200
    assert retry_response.json()["files_processed"] == 1


def test_upload_endpoint_rejects_oversized_batches(authenticated_api):
    client, token, _ = authenticated_api
    headers = {"Authorization": f"Bearer {token()}"}
    response = client.post(
        "/api/import/csv",
        headers=headers,
        files={"files": ("large.csv", b"x" * (8 * 1024 * 1024 + 1), "text/csv")},
    )
    assert response.status_code == 413


def test_local_authentication_cannot_be_used_for_production():
    with pytest.raises(RuntimeError, match="Hosted deployments"):
        authentication.validate_auth_configuration(
            Settings(app_env="production", auth_mode="local")
        )
    with pytest.raises(RuntimeError, match="loopback"):
        authentication.validate_auth_configuration(Settings(auth_mode="local", api_host="0.0.0.0"))


def test_only_a_verified_email_is_trusted_for_privileges(authenticated_api):
    _, token, settings = authenticated_api

    verified = authentication.verify_identity_token(
        token(email="owner@example.com", email_verified=True), settings
    )
    unverified = authentication.verify_identity_token(
        token(email="owner@example.com", email_verified=False), settings
    )
    string_true = authentication.verify_identity_token(
        token(email="owner@example.com", email_verified="true"), settings
    )
    missing = authentication.verify_identity_token(token(email="owner@example.com"), settings)

    assert verified.email == "owner@example.com"
    assert string_true.email == "owner@example.com"
    assert unverified.email is None
    assert missing.email is None
    # The account identity does not depend on the email claim.
    assert verified.owner_id == unverified.owner_id


def test_unverified_email_cannot_claim_admin_access(authenticated_api, monkeypatch):
    client, token, settings = authenticated_api
    monkeypatch.setattr(settings, "analytics_admin_emails", ["owner@example.com"])

    response = client.get(
        "/api/admin/analytics/summary",
        headers={"Authorization": f"Bearer {token('attacker', email='owner@example.com', email_verified=False)}"},
    )

    assert response.status_code == 403
