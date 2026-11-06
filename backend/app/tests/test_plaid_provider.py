from types import SimpleNamespace

from app.infrastructure.fidelity.plaid_provider import PlaidFidelityAccessProvider


def test_checking_history_reads_all_pages(monkeypatch) -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace(plaid_products={"transactions"}))
    pages = {
        0: {
            "transactions": [{"transaction_id": "first"}],
            "total_transactions": 2,
        },
        1: {
            "transactions": [{"transaction_id": "older"}],
            "total_transactions": 2,
        },
    }
    offsets = []

    def fake_post(path, payload):
        assert path == "/transactions/get"
        offset = payload["options"]["offset"]
        offsets.append(offset)
        return pages[offset]

    monkeypatch.setattr(provider, "_post", fake_post)

    result = provider._sync_checking_transactions({"access_token": "token"})

    assert [item["transaction_id"] for item in result["added"]] == [
        "first",
        "older",
    ]
    assert offsets == [0, 1]


def test_link_token_requests_maximum_transaction_history(monkeypatch) -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace(
        plaid_products=["transactions"],
        plaid_country_codes=["US"],
        app_name="Emerald",
        plaid_configured=True,
        resolved_plaid_credentials=("client", "secret"),
    ))

    captured = {}

    def fake_post(path, payload):
        captured.update(payload)
        return {"link_token": "link", "expiration": "2026-11-05T00:00:00Z"}

    monkeypatch.setattr(provider, "_post", fake_post)
    provider.create_link_token("user")

    assert captured["transactions"]["days_requested"] == 730
