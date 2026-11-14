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
