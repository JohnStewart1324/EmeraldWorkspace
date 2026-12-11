from datetime import date
from decimal import Decimal
from uuid import uuid4

from app.application.portfolio_ai_service import (
    AI_SAFETY_REFUSAL,
    _contains_prohibited_advice,
    _extract_json,
    _sanitize_analysis,
    _sanitize_chat_response,
    build_portfolio_context,
)
from app.domain.common import Money
from app.domain.portfolio.entities import InvestmentTransaction, PortfolioSnapshot


def test_prohibited_advice_patterns_are_detected() -> None:
    assert _contains_prohibited_advice("You should sell the concentrated position.")
    assert _contains_prohibited_advice("I recommend increasing your allocation.")
    assert _contains_prohibited_advice("Sell now.")
    assert not _contains_prohibited_advice("Your largest holding is 37.5% of the portfolio.")
    assert not _contains_prohibited_advice("The transaction type was Buy.")


def test_chat_context_includes_transaction_facts_for_factual_questions() -> None:
    snapshot = PortfolioSnapshot(
        total_market_value=Money(Decimal("0")),
        total_cost_basis=Money(Decimal("0")),
        total_unrealized_gain_loss=Money(Decimal("0")),
        total_unrealized_gain_loss_percent=Decimal("0"),
        cash_value=Money(Decimal("0")),
        holdings=[],
        allocation=[],
        performance=[],
        last_updated_at=None,
    )
    transaction = InvestmentTransaction(
        id=uuid4(),
        account_id=uuid4(),
        account_name="Chase Checking",
        security=None,
        transaction_type="purchase",
        category="food_drink",
        trade_date=date(2026, 10, 15),
        settle_date=None,
        quantity=None,
        price=None,
        amount=Money(Decimal("-25.36")),
        fees=Money(Decimal("0")),
        description="Card Purchase Panda Express",
    )

    context = build_portfolio_context(snapshot, [transaction])

    assert context["transactions"] == [{
        "date": "2026-10-15",
        "account": "Chase Checking",
        "type": "purchase",
        "category": "food_drink",
        "amount": -25.36,
        "description": "Card Purchase Panda Express",
    }]


def test_analysis_context_includes_transaction_facts() -> None:
    snapshot = PortfolioSnapshot(
        total_market_value=Money(Decimal("0")),
        total_cost_basis=Money(Decimal("0")),
        total_unrealized_gain_loss=Money(Decimal("0")),
        total_unrealized_gain_loss_percent=Decimal("0"),
        cash_value=Money(Decimal("0")),
        holdings=[],
        allocation=[],
        performance=[],
        last_updated_at=None,
    )
    transaction = InvestmentTransaction(
        id=uuid4(),
        account_id=uuid4(),
        account_name="Checking",
        security=None,
        transaction_type="purchase",
        category="eating_out",
        trade_date=date(2026, 11, 1),
        settle_date=None,
        quantity=None,
        price=None,
        amount=Money(Decimal("-18.00")),
        fees=Money(Decimal("0")),
        description="Card Purchase Cafe",
    )

    assert build_portfolio_context(snapshot, transactions=[transaction])["transactions"][0]["description"] == "Card Purchase Cafe"


def test_extract_json_accepts_responses_api_output_text() -> None:
    assert _extract_json({"output_text": '{"reply":"Ready","visuals":[]}'}) == {
        "reply": "Ready",
        "visuals": [],
    }


def test_extract_json_accepts_nested_json_with_markdown_fence() -> None:
    assert _extract_json({"output": [{"content": [{"text": "```json\n{\"reply\":\"Ready\",\"visuals\":[]}\n```"}]}]}) == {
        "reply": "Ready",
        "visuals": [],
    }


def test_extract_json_accepts_deeply_nested_parsed_response() -> None:
    assert _extract_json({"output": [{"content": [{"parsed": {"reply": "Ready", "visuals": []}}]}]}) == {
        "reply": "Ready",
        "visuals": [],
    }


def test_response_refusal_is_detected() -> None:
    from app.application.portfolio_ai_service import _contains_response_refusal

    assert _contains_response_refusal({"output": [{"content": [{"refusal": "Cannot comply."}]}]})
    assert not _contains_response_refusal({"output_text": "{\"reply\":\"Ready\",\"visuals\":[]}"})


def test_chat_output_is_replaced_when_it_contains_instructions() -> None:
    result = _sanitize_chat_response({
        "reply": "You should buy more diversified funds.",
        "visuals": [{"title": "Action", "body": "Increase your allocation", "items": []}],
    })
    assert result == {"reply": AI_SAFETY_REFUSAL, "visuals": []}


def test_analysis_output_gets_fixed_disclosure_and_safe_fallback() -> None:
    result = _sanitize_analysis({
        "headline": "Action plan",
        "summary": "You should rebalance now.",
        "highlights": [],
        "watchouts": [],
        "next_steps": [],
        "disclaimer": "model supplied text",
    })
    assert result["summary"] == AI_SAFETY_REFUSAL
    assert result["disclaimer"].startswith("Emerald AI provides general educational information")


def _empty_snapshot() -> PortfolioSnapshot:
    return PortfolioSnapshot(
        total_market_value=Money(Decimal("0")),
        total_cost_basis=Money(Decimal("0")),
        total_unrealized_gain_loss=Money(Decimal("0")),
        total_unrealized_gain_loss_percent=Decimal("0"),
        cash_value=Money(Decimal("0")),
        holdings=[],
        allocation=[],
        performance=[],
        last_updated_at=None,
    )


def _purchase(day: date) -> InvestmentTransaction:
    return InvestmentTransaction(
        id=uuid4(), account_id=uuid4(), account_name="Checking", security=None,
        transaction_type="purchase", category="groceries", trade_date=day, settle_date=None,
        quantity=None, price=None, amount=Money(Decimal("-10")), fees=Money(Decimal("0")),
        description="Grocery store",
    )


def test_ai_context_sends_only_the_last_year_of_transactions() -> None:
    from datetime import timedelta

    latest = date(2026, 11, 13)
    transactions = [_purchase(latest - timedelta(days=offset)) for offset in (0, 30, 364, 365, 400, 900)]

    dates = [item["date"] for item in build_portfolio_context(_empty_snapshot(), transactions)["transactions"]]

    assert dates == ["2026-11-13", "2026-10-14", "2025-11-14"]


def test_ai_context_caps_the_number_of_transactions() -> None:
    from datetime import timedelta

    from app.application.portfolio_ai_service import AI_MAX_TRANSACTIONS

    latest = date(2026, 11, 13)
    transactions = [_purchase(latest - timedelta(days=offset % 300)) for offset in range(AI_MAX_TRANSACTIONS + 500)]

    assert len(build_portfolio_context(_empty_snapshot(), transactions)["transactions"]) == AI_MAX_TRANSACTIONS


def test_openai_requests_opt_out_of_response_storage(monkeypatch) -> None:
    from types import SimpleNamespace

    import httpx

    from app.application import portfolio_ai_service as service

    sent: list[dict] = []

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def post(self, url, headers=None, json=None):
            sent.append(json)
            return httpx.Response(200, json={"output_text": '{"reply": "ok", "visuals": []}'}, request=httpx.Request("POST", url))

    monkeypatch.setattr(service.httpx, "Client", FakeClient)
    settings = SimpleNamespace(resolved_openai_api_key="test-key", openai_model="test-model")

    service.generate_portfolio_chat(_empty_snapshot(), "What is my balance?", settings)

    assert sent and sent[0]["store"] is False


def test_emerald_ai_knows_how_to_contact_emerald(monkeypatch) -> None:
    from types import SimpleNamespace

    import httpx

    from app.application import portfolio_ai_service as service

    sent: list[dict] = []

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def post(self, url, headers=None, json=None):
            sent.append(json)
            return httpx.Response(200, json={"output_text": '{"reply": "ok", "visuals": []}'}, request=httpx.Request("POST", url))

    monkeypatch.setattr(service.httpx, "Client", FakeClient)
    settings = SimpleNamespace(
        resolved_openai_api_key="test-key", openai_model="test-model",
        support_email="help@example.com", support_phone="(555) 010-0000",
        support_mailing_address="1 Example Way",
    )
    service.generate_portfolio_chat(_empty_snapshot(), "How do I contact this website's owner?", settings)
    instructions = sent[0]["input"][0]["content"][0]["text"]
    for detail in ("help@example.com", "(555) 010-0000", "1 Example Way", "/privacy"):
        assert detail in instructions
    # Without a phone configured, no phone line is given (never invented).
    assert "Support phone" not in service.support_contact_text(SimpleNamespace(support_email="a@b.c"))



def test_emerald_ai_knows_plans_prices_and_the_users_plan() -> None:
    from app.core.product_facts import product_facts_text

    facts = product_facts_text("plus")
    for detail in ("$9.99/month", "$99/year", "$19.99/month", "free forever", "up to 10 accounts",
                   "20 Emerald AI prompts per day", "currently on the Plus plan", "Plaid",
                   "14-day free trial", "card is required"):
        assert detail in facts
