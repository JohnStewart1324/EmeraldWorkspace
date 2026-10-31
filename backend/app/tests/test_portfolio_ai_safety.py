from app.application.portfolio_ai_service import (
    AI_SAFETY_REFUSAL,
    _contains_prohibited_advice,
    _sanitize_analysis,
    _sanitize_chat_response,
)


def test_prohibited_advice_patterns_are_detected() -> None:
    assert _contains_prohibited_advice("You should sell the concentrated position.")
    assert _contains_prohibited_advice("I recommend increasing your allocation.")
    assert not _contains_prohibited_advice("Your largest holding is 37.5% of the portfolio.")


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
