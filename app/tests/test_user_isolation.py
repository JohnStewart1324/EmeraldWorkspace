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


def test_recurring_payment_can_be_hidden_but_not_given_an_arbitrary_category(authenticated_api, engine):
    client, token, settings = authenticated_api
    alice = authentication.verify_identity_token(token(), settings)
    account_id = str(import_for(engine, alice.owner_id))
    headers = {"Authorization": f"Bearer {token()}"}

    hidden = client.put(
        "/api/portfolio/recurring-payment-preferences",
        headers=headers,
        json={"account_id": account_id, "stream_key": "local florist", "category": "hidden"},
    )
    assert hidden.status_code == 200
    assert hidden.json() == {"stream_key": "local florist", "category": "hidden"}

    invalid = client.put(
        "/api/portfolio/recurring-payment-preferences",
        headers=headers,
        json={"account_id": account_id, "stream_key": "local florist", "category": "delete"},
    )
    assert invalid.status_code == 422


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


def _goal(goal_id="goal-trip", name="Trip", **changes):
    body = {
        "id": goal_id, "name": name, "target": "3000.00", "target_month": "2027-06", "monthly_plan": None,
        "created_at": "2026-11-14",
        "contributions": [
            {"id": "entry-start", "date": "2026-11-14", "amount": "500.00", "note": "Starting balance", "kind": "starting"},
            {"id": "entry-1", "date": "2026-11-15", "amount": "125.50"},
        ],
    }
    body.update(changes)
    return body


def test_savings_goals_are_private_to_each_signed_in_user(authenticated_api):
    client, token, _ = authenticated_api
    alice = {"Authorization": f"Bearer {token('alice')}"}
    bob = {"Authorization": f"Bearer {token('bob')}"}

    created = client.put("/api/goals/goal-trip", json=_goal(), headers=alice)
    assert created.status_code == 200
    assert created.json()["contributions"][1]["amount"] == "125.50"

    assert client.get("/api/goals", headers=bob).json() == []
    # Reusing Alice's id gives Bob his own goal; it never overwrites hers.
    assert client.put("/api/goals/goal-trip", json=_goal(name="Bob's trip", target="10.00"), headers=bob).status_code == 200
    # Bob deleting that id removes only his goal.
    assert client.delete("/api/goals/goal-trip", headers=bob).status_code == 204

    alice_goals = client.get("/api/goals", headers=alice).json()
    assert [goal["name"] for goal in alice_goals] == ["Trip"]
    assert alice_goals[0]["target"] == "3000.00"
    assert client.get("/api/goals", headers=bob).json() == []


def test_basic_plan_keeps_one_goal_and_paid_plans_add_more(authenticated_api, monkeypatch):
    from app.interfaces.api.routes import billing

    client, token, _ = authenticated_api
    alice = {"Authorization": f"Bearer {token('alice')}"}
    assert client.put("/api/goals/goal-trip", json=_goal(), headers=alice).status_code == 200

    blocked = client.put("/api/goals/goal-car", json=_goal("goal-car", "Car"), headers=alice)
    assert blocked.status_code == 402
    assert "Plus or Pro" in blocked.json()["detail"]
    # The goal Basic includes can still be edited.
    assert client.put("/api/goals/goal-trip", json=_goal(name="Japan"), headers=alice).status_code == 200

    plus = SimpleNamespace(plan_id="plus", status="active", payment_failed_at=None)
    monkeypatch.setattr(billing, "ensure_promotional_subscription", lambda *_args: plus)
    assert client.put("/api/goals/goal-car", json=_goal("goal-car", "Car"), headers=alice).status_code == 200
    assert client.put("/api/goals/goal-home", json=_goal("goal-home", "Home"), headers=alice).status_code == 200

    # A lapsed subscription falls back to Basic: no new goals, existing ones are kept.
    lapsed = SimpleNamespace(plan_id="plus", status="canceled", payment_failed_at=None)
    monkeypatch.setattr(billing, "ensure_promotional_subscription", lambda *_args: lapsed)
    assert client.put("/api/goals/goal-boat", json=_goal("goal-boat", "Boat"), headers=alice).status_code == 402
    assert len(client.get("/api/goals", headers=alice).json()) == 3


def test_savings_goal_updates_replace_the_stored_goal(authenticated_api):
    client, token, _ = authenticated_api
    alice = {"Authorization": f"Bearer {token('alice')}"}
    client.put("/api/goals/goal-trip", json=_goal(), headers=alice)

    updated = _goal(name="Japan trip", target_month=None, monthly_plan="350.00", contributions=[])
    assert client.put("/api/goals/goal-trip", json=updated, headers=alice).status_code == 200

    [goal] = client.get("/api/goals", headers=alice).json()
    assert goal["name"] == "Japan trip"
    assert goal["target_month"] is None and goal["monthly_plan"] == "350.00"
    assert goal["contributions"] == []


@pytest.mark.parametrize(
    "changes",
    [
        {"name": "   "},
        {"target": "0"},
        {"target_month": "2027-13"},
        {"monthly_plan": "100.00"},  # both plans at once
        {"contributions": [{"id": "x", "date": "2026-11-14", "amount": "0"}]},
        {"contributions": [{"id": "../x", "date": "2026-11-14", "amount": "5"}]},
    ],
)
def test_invalid_savings_goals_are_rejected(authenticated_api, changes):
    client, token, _ = authenticated_api
    response = client.put(
        "/api/goals/goal-trip", json=_goal(**changes), headers={"Authorization": f"Bearer {token('alice')}"}
    )
    assert response.status_code == 422


def test_goal_id_in_body_must_match_the_url(authenticated_api):
    client, token, _ = authenticated_api
    response = client.put("/api/goals/other", json=_goal(), headers={"Authorization": f"Bearer {token('alice')}"})
    assert response.status_code == 400


def test_savings_goals_require_sign_in(authenticated_api):
    client, _, _ = authenticated_api
    assert client.get("/api/goals").status_code == 401


def test_deleting_owner_data_removes_their_goals_only(authenticated_api, engine):
    client, token, settings = authenticated_api
    client.put("/api/goals/goal-trip", json=_goal(), headers={"Authorization": f"Bearer {token('alice')}"})
    client.put("/api/goals/goal-trip", json=_goal(), headers={"Authorization": f"Bearer {token('bob')}"})
    alice = authentication.verify_identity_token(token(), settings)

    from app.infrastructure.repositories import SQLAlchemyAccountRepository

    with UserSession(engine, owner_id=alice.owner_id, autoflush=False) as session:
        SQLAlchemyAccountRepository(session).delete_owner_data()

    assert client.get("/api/goals", headers={"Authorization": f"Bearer {token('alice')}"}).json() == []
    assert len(client.get("/api/goals", headers={"Authorization": f"Bearer {token('bob')}"}).json()) == 1


def test_consents_are_recorded_per_user_and_require_the_current_version(authenticated_api):
    client, token, _ = authenticated_api
    alice = {"Authorization": f"Bearer {token('alice')}"}
    bob = {"Authorization": f"Bearer {token('bob')}"}

    initial = client.get("/api/consents", headers=alice).json()
    assert set(initial["outstanding"]) == {"terms_of_service", "privacy_policy"}
    versions = initial["current_versions"]

    # Accepting an outdated version is rejected, so users only agree to what they saw.
    stale = client.post(
        "/api/consents/accept",
        json={"consent_types": ["terms_of_service"], "versions": {"terms_of_service": "0.9"}},
        headers=alice,
    )
    assert stale.status_code == 409

    accepted = client.post(
        "/api/consents/accept",
        json={"consent_types": ["terms_of_service", "privacy_policy"], "versions": versions},
        headers={**alice, "User-Agent": "pytest-browser"},
    )
    assert accepted.status_code == 200
    body = accepted.json()
    assert body["outstanding"] == []
    assert {row["consent_type"] for row in body["history"]} == {"terms_of_service", "privacy_policy"}
    assert all(row["action"] == "granted" and row["source"] == "web_acceptance" for row in body["history"])

    # Bob's consent state is independent of Alice's.
    assert set(client.get("/api/consents", headers=bob).json()["outstanding"]) == {"terms_of_service", "privacy_policy"}


def test_consent_history_keeps_plaid_grants_and_revocations(engine):
    from app.application.consent_service import (
        GRANTED,
        PLAID_CONSENT_VERSION,
        PLAID_DATA_SHARING,
        REVOKED,
        consent_history,
        record_consent,
    )

    with UserSession(engine, owner_id="alice", autoflush=False) as session:
        record_consent(session, owner_id="alice", consent_type=PLAID_DATA_SHARING, version=PLAID_CONSENT_VERSION,
                       action=GRANTED, source="plaid_link", institution_name="Chase", connection_ref="c-1")
        record_consent(session, owner_id="alice", consent_type=PLAID_DATA_SHARING, version=PLAID_CONSENT_VERSION,
                       action=REVOKED, source="plaid_disconnect")
    with UserSession(engine, owner_id="bob", autoflush=False) as session:
        assert consent_history(session) == []
    with UserSession(engine, owner_id="alice", autoflush=False) as session:
        actions = sorted(row.action for row in consent_history(session))
        assert actions == [GRANTED, REVOKED]


def _fire(**changes):
    body = {"age": 35, "assets": 41631.76, "savings": 1000, "spending": 50000, "income": 0,
            "returnRate": 7, "inflation": 3, "withdrawal": 4, "horizon": 60}
    body.update(changes)
    return body


def test_fire_assumptions_are_saved_per_user(authenticated_api):
    client, token, _ = authenticated_api
    alice = {"Authorization": f"Bearer {token('alice')}"}
    bob = {"Authorization": f"Bearer {token('bob')}"}

    assert client.get("/api/fire", headers=alice).json()["assumptions"] is None

    saved = client.put("/api/fire", json=_fire(age=41, returnRate=6.5), headers=alice)
    assert saved.status_code == 200
    assert saved.json()["assumptions"]["returnRate"] == 6.5

    # A second save replaces the first; Bob never sees Alice's assumptions.
    client.put("/api/fire", json=_fire(age=42), headers=alice)
    assert client.get("/api/fire", headers=alice).json()["assumptions"]["age"] == 42
    assert client.get("/api/fire", headers=bob).json()["assumptions"] is None


def test_fire_assumptions_reject_out_of_range_values(authenticated_api):
    client, token, _ = authenticated_api
    alice = {"Authorization": f"Bearer {token('alice')}"}

    assert client.put("/api/fire", json=_fire(withdrawal=0), headers=alice).status_code == 422
    assert client.put("/api/fire", json=_fire(age=-1), headers=alice).status_code == 422


def test_activity_months_are_listed_newest_first_on_sqlite(engine):
    # list_activity_months must not use Postgres-only SQL (it previously used to_char).
    import_for(engine, "alice")
    with UserSession(engine, owner_id="alice", autoflush=False) as session:
        months = SQLAlchemyPortfolioReadRepository(session).list_activity_months()
    assert [month.id for month in months] == ["2026-01"]
    assert months[0].start_date.isoformat() == "2026-01-01"
    assert months[0].end_date.isoformat() == "2026-01-31"


def test_admin_status_follows_the_configured_admin_emails(authenticated_api, monkeypatch):
    client, token, settings = authenticated_api
    monkeypatch.setattr(settings, "analytics_admin_emails", ["owner@example.com", "Second.Admin@example.com"])

    def status(email, verified=True):
        headers = {"Authorization": f"Bearer {token('user-' + email, email=email, email_verified=verified)}"}
        return client.get("/api/admin/me", headers=headers).json()["is_admin"]

    assert status("owner@example.com") is True
    assert status("second.admin@example.com") is True  # case-insensitive
    assert status("someone@example.com") is False
    assert status("owner@example.com", verified=False) is False  # unverified emails never count


def test_portfolio_history_includes_savings_as_its_own_series(engine):
    from decimal import Decimal

    savings_csv = (
        "Posting Date,Description,Type,Amount,Balance,Check or Slip #,Account Number,Account Name\n"
        "01/04/2026,Online Transfer from CHK,Credit,400.00,5400.00,,000000218821,Chase Savings\n"
        "01/30/2026,Interest Payment,Credit,18.00,5418.00,,000000218821,Chase Savings\n"
    )
    with UserSession(engine, owner_id="alice", autoflush=False) as session:
        CsvImportService(SQLAlchemyCsvImportRepository(session)).import_files(
            [("chase.csv", CSV), ("savings.csv", savings_csv)]
        )
        snapshot = SQLAlchemyPortfolioReadRepository(session).get_snapshot()

    latest = snapshot.performance[-1]
    assert latest.checking.amount == Decimal("100.00")
    assert latest.savings.amount == Decimal("5418.00")
    assert latest.value.amount == Decimal("5518.00")


def test_sync_status_is_private_to_the_job_owner(authenticated_api, engine):
    from app.infrastructure.models import PlaidSyncJobModel

    client, token, settings = authenticated_api
    alice = authentication.verify_identity_token(token(), settings)
    with UserSession(engine, owner_id=alice.owner_id) as session:
        job = PlaidSyncJobModel(owner_id=alice.owner_id, status="completed")
        session.add(job)
        session.commit()
        job_id = job.id
    own = client.get(f"/api/integrations/fidelity/sync-status/{job_id}", headers={"Authorization": f"Bearer {token()}"})
    assert own.status_code == 200
    foreign = client.get(f"/api/integrations/fidelity/sync-status/{job_id}", headers={"Authorization": f"Bearer {token('bob')}"})
    assert foreign.status_code == 404


def test_data_exports_are_rate_limited_per_user(authenticated_api, monkeypatch):
    from app.core.rate_limit import data_export_limiter
    from app.interfaces.api.routes import data_export

    client, token, _ = authenticated_api
    data_export_limiter.reset()
    artifact = SimpleNamespace(download_url="https://example.invalid/x", expires_at=datetime.now(UTC), source_files_included=0)
    monkeypatch.setattr(data_export, "create_export", lambda *args: artifact)
    try:
        alice = {"Authorization": f"Bearer {token()}"}
        statuses = [client.post("/api/data-export", headers=alice).status_code for _ in range(11)]
        assert statuses[:10] == [200] * 10 and statuses[10] == 429
        assert client.post("/api/data-export", headers={"Authorization": f"Bearer {token('bob')}"}).status_code == 200
    finally:
        data_export_limiter.reset()


def test_open_privacy_requests_are_capped(authenticated_api):
    client, token, _ = authenticated_api
    alice = {"Authorization": f"Bearer {token()}"}
    body = {"request_type": "access", "details": "Please send me my data."}
    statuses = [client.post("/api/privacy/requests", json=body, headers=alice).status_code for _ in range(11)]
    assert statuses[:10] == [201] * 10 and statuses[10] == 429
    padded = {"request_type": "access", "details": "   short    "}
    bob = {"Authorization": f"Bearer {token('bob')}"}
    assert client.post("/api/privacy/requests", json=padded, headers=bob).status_code == 422


def test_public_analytics_only_accepts_site_paths(authenticated_api):
    client, _, _ = authenticated_api
    good = {"event_name": "page_view", "path": "/legal/privacy", "session_id": "a" * 20}
    assert client.post("/api/analytics/events", json=good).status_code == 202
    for path in ["<script>alert(1)</script>", "https://spam.example/", "/buy pills now"]:
        assert client.post("/api/analytics/events", json={**good, "path": path}).status_code == 422


def test_unreadable_upload_shows_a_plain_message_not_library_errors(authenticated_api):
    client, token, _ = authenticated_api
    headers = {"Authorization": f"Bearer {token()}"}
    response = client.post(
        "/api/import/csv",
        headers=headers,
        files=[("files", ("statement.pdf", b"%PDF-1.4 not really a pdf", "application/pdf"))],
    )
    assert response.status_code in (200, 400)
    items = client.get("/api/import/inbox", headers=headers).json()["items"]
    failed = [item for item in items if item["file_name"] == "statement.pdf"]
    assert failed and failed[0]["status"] == "error"
    assert "could not be read" in failed[0]["message"]
    assert "Root" not in failed[0]["message"]


def test_nul_characters_are_rejected_before_reaching_the_database(authenticated_api):
    client, token, _ = authenticated_api
    headers = {"Authorization": f"Bearer {token()}", "Content-Type": "application/json"}
    goal = '{"id":"goal-1","name":"Trip\u0000","target":100,"contributions":[],"created_at":"2026-11-01"}'
    response = client.put("/api/goals/goal-1", content=goal, headers=headers)
    assert response.status_code == 400
    assert "NUL" in response.json()["detail"]
    clean = goal.replace("\u0000", "")
    assert client.put("/api/goals/goal-1", content=clean, headers=headers).status_code == 200


@pytest.mark.parametrize(
    "plan_id,daily_limit",
    [("plus", 20), ("pro", 100)],
)
def test_paid_plans_get_a_daily_emerald_ai_allowance(authenticated_api, monkeypatch, plan_id, daily_limit):
    from app.interfaces.api.routes import billing, portfolio

    assert portfolio.CHAT_PROMPTS_PER_DAY[plan_id] == daily_limit
    record = SimpleNamespace(plan_id=plan_id, status="active", payment_failed_at=None)
    monkeypatch.setattr(billing, "ensure_promotional_subscription", lambda *_args: record)
    monkeypatch.setattr(portfolio, "ensure_promotional_subscription", lambda *_args: record)
    monkeypatch.setattr(portfolio, "is_database_reachable", lambda: True)
    monkeypatch.setattr(portfolio, "generate_portfolio_chat", lambda *_args, **_kw: {"reply": "ok", "visuals": []})
    # Shrink the allowance so the test can reach it quickly.
    monkeypatch.setitem(portfolio.CHAT_PROMPTS_PER_DAY, plan_id, 2)

    client, token, _ = authenticated_api
    alice = {"Authorization": f"Bearer {token('alice')}"}
    first = client.post("/api/portfolio/chat", json={"message": "hi"}, headers=alice)
    assert first.status_code == 200
    assert first.json()["chat_daily_limit"] == 2
    assert first.json()["chat_prompts_remaining_today"] == 1
    assert client.post("/api/portfolio/chat", json={"message": "hi"}, headers=alice).status_code == 200
    limited = client.post("/api/portfolio/chat", json={"message": "hi"}, headers=alice)
    assert limited.status_code == 429
    assert f"{plan_id.title()} plan includes 2 Emerald AI prompts per day" in limited.json()["detail"]


def test_basic_plan_has_three_free_emerald_ai_prompts(authenticated_api, monkeypatch):
    from app.interfaces.api.routes import portfolio

    monkeypatch.setattr(portfolio, "ensure_promotional_subscription", lambda *_args: None)
    monkeypatch.setattr(portfolio, "is_database_reachable", lambda: True)
    monkeypatch.setattr(portfolio, "generate_portfolio_chat", lambda *_args, **_kw: {"reply": "ok", "visuals": []})
    client, token, _ = authenticated_api
    alice = {"Authorization": f"Bearer {token('alice')}"}
    statuses = [client.post("/api/portfolio/chat", json={"message": "hi"}, headers=alice).status_code for _ in range(4)]
    assert statuses == [200, 200, 200, 402]


def _analysis(*_args, **_kw):
    return {
        "headline": "h", "summary": "s", "highlights": [], "watchouts": [], "next_steps": [],
        "disclaimer": "d", "generated_at": datetime.now(UTC), "data_as_of": None,
    }


@pytest.mark.parametrize("plan_id,monthly,blocked_status", [("plus", 5, 402), ("pro", 30, 429)])
def test_paid_plans_get_a_monthly_ai_analysis_allowance(
    authenticated_api, monkeypatch, plan_id, monthly, blocked_status
):
    import dataclasses

    from app.core import plan_limits
    from app.interfaces.api.routes import billing, portfolio

    assert plan_limits.limits_for(plan_id).ai_analyses_per_month == monthly
    record = SimpleNamespace(plan_id=plan_id, status="active", payment_failed_at=None)
    monkeypatch.setattr(billing, "ensure_promotional_subscription", lambda *_args: record)
    monkeypatch.setattr(portfolio, "is_database_reachable", lambda: True)
    monkeypatch.setattr(portfolio, "generate_portfolio_analysis", _analysis)
    # Shrink the allowance so the test reaches it quickly.
    monkeypatch.setitem(
        plan_limits.PLAN_LIMITS,
        plan_id,
        dataclasses.replace(plan_limits.PLAN_LIMITS[plan_id], ai_analyses_per_month=2),
    )
    client, token, _ = authenticated_api
    alice = {"Authorization": f"Bearer {token('alice')}"}
    # The same account can be analysed again; the allowance is per month, not per account.
    statuses = [client.post("/api/portfolio/analysis", json={}, headers=alice).status_code for _ in range(3)]
    assert statuses == [200, 200, blocked_status]
    # Another user has their own allowance.
    bob = {"Authorization": f"Bearer {token('bob')}"}
    assert client.post("/api/portfolio/analysis", json={}, headers=bob).status_code == 200


def test_basic_plan_gets_one_free_analysis_per_account(authenticated_api, monkeypatch):
    from app.interfaces.api.routes import billing, portfolio

    monkeypatch.setattr(billing, "ensure_promotional_subscription", lambda *_args: None)
    monkeypatch.setattr(portfolio, "is_database_reachable", lambda: True)
    monkeypatch.setattr(portfolio, "generate_portfolio_analysis", _analysis)
    client, token, _ = authenticated_api
    alice = {"Authorization": f"Bearer {token('alice')}"}
    assert client.post("/api/portfolio/analysis", json={}, headers=alice).status_code == 200
    second = client.post("/api/portfolio/analysis", json={}, headers=alice)
    assert second.status_code == 402
    assert "Plus or Pro" in second.json()["detail"]


def test_plaid_linking_stops_at_the_plan_total_account_limit(authenticated_api, engine, monkeypatch):
    from app.interfaces.api.routes import billing, integrations

    record = SimpleNamespace(plan_id="plus", status="active", payment_failed_at=None)
    monkeypatch.setattr(billing, "ensure_promotional_subscription", lambda *_args: record)
    monkeypatch.setattr(integrations, "ensure_promotional_subscription", lambda *_args: record)
    import hashlib

    client, token, settings = authenticated_api
    alice = {"Authorization": f"Bearer {token('alice')}"}
    owner = "oidc:" + hashlib.sha256(f"{settings.oidc_issuer}\0alice".encode()).hexdigest()
    with UserSession(engine, owner_id=owner) as session:
        for index in range(10):
            session.add(AccountModel(
                provider="institution_csv", provider_account_id=f"acct-{index}", name=f"A{index}",
                account_type="checking", institution_name="Bank",
            ))
        session.commit()
    response = client.post("/api/integrations/fidelity/link-token", json={}, headers=alice)
    assert response.status_code == 402
    assert "Plus plan includes up to 10 accounts" in response.json()["detail"]


def test_subscription_reports_plan_usage(authenticated_api, monkeypatch):
    from app.interfaces.api.routes import billing

    monkeypatch.setattr(billing, "ensure_promotional_subscription", lambda *_args: None)
    client, token, _ = authenticated_api
    alice = {"Authorization": f"Bearer {token('alice')}"}
    body = client.get("/api/billing/subscription", headers=alice).json()
    assert body["effective_plan_id"] == "basic"
    assert body["usage"] == {
        "accounts": {"used": 0, "limit": 2},
        "statement_imports": {"used": 0, "limit": 5},
        "ai_analyses": {"used": 0, "limit": None},
        "chat_prompts": {"used": 0, "limit": 3, "period": "total"},
    }


def test_complimentary_plus_needs_a_verified_listed_email(authenticated_api):
    client, token, settings = authenticated_api
    settings.promotional_plus_emails = ["Helper@Example.com"]
    settings.promotional_pro_emails = ["both@example.com"]

    def plan(subject, **claims):
        headers = {"Authorization": f"Bearer {token(subject, **claims)}"}
        return client.get("/api/billing/subscription", headers=headers).json()

    granted = plan("helper", email="helper@example.com", email_verified=True)
    assert granted["effective_plan_id"] == "plus"
    assert granted["usage"]["accounts"]["limit"] == 10
    # An unverified email could be anyone's, so it grants nothing.
    assert plan("impostor", email="helper@example.com", email_verified=False)["effective_plan_id"] == "basic"
    # Pro wins when an email is on both lists.
    settings.promotional_plus_emails = ["both@example.com"]
    assert plan("both", email="both@example.com", email_verified=True)["effective_plan_id"] == "pro"


def test_deleting_owner_data_removes_their_plan_usage_only(engine):
    from app.infrastructure.models import PlanUsageModel
    from app.infrastructure.plan_usage import STATEMENT_IMPORTS, add_usage
    from app.infrastructure.repositories import SQLAlchemyAccountRepository

    for owner in ("oidc:alice", "oidc:bob"):
        with UserSession(engine, owner_id=owner, autoflush=False) as session:
            add_usage(session, owner, STATEMENT_IMPORTS)
            session.commit()
    with UserSession(engine, owner_id="oidc:alice", autoflush=False) as session:
        SQLAlchemyAccountRepository(session).delete_owner_data()
    with UserSession(engine, owner_id="oidc:alice", autoflush=False) as session:
        assert session.query(PlanUsageModel).count() == 0
    with UserSession(engine, owner_id="oidc:bob", autoflush=False) as session:
        assert session.query(PlanUsageModel).count() == 1


def test_chat_usage_counts_one_per_prompt_and_is_reported(authenticated_api, monkeypatch):
    from app.interfaces.api.routes import billing, portfolio

    record = SimpleNamespace(
        plan_id="pro", status="active", payment_failed_at=None, interval=None,
        current_period_end=None, cancel_at_period_end=False,
    )
    monkeypatch.setattr(billing, "ensure_promotional_subscription", lambda *_args: record)
    monkeypatch.setattr(portfolio, "ensure_promotional_subscription", lambda *_args: record)
    monkeypatch.setattr(portfolio, "is_database_reachable", lambda: True)
    monkeypatch.setattr(portfolio, "generate_portfolio_chat", lambda *_args, **_kw: {"reply": "ok", "visuals": []})
    client, token, _ = authenticated_api
    alice = {"Authorization": f"Bearer {token('alice')}"}
    for _ in range(2):
        reply = client.post("/api/portfolio/chat", json={"message": "hi"}, headers=alice).json()
    assert reply["chat_prompts_remaining_today"] == 98
    usage = client.get("/api/billing/subscription", headers=alice).json()["usage"]["chat_prompts"]
    assert usage == {"used": 2, "limit": 100, "period": "day"}
