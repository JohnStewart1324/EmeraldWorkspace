"""Server-side AI portfolio interpretation with a deliberately small data contract."""

import json
import re
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

import httpx

from app.core.config import Settings
from app.domain.portfolio.entities import PortfolioSnapshot


class PortfolioAIUnavailable(RuntimeError):
    pass


EMERALD_AI_DISCLOSURE = (
    "Emerald AI provides general educational information based on the data you provide. "
    "It is not a registered investment adviser, broker-dealer, financial planner, tax adviser, "
    "or fiduciary. It does not provide personalized investment advice or recommendations to buy, "
    "sell, or hold securities. Information may be incomplete, delayed, or inaccurate. Consider "
    "your objectives, risk tolerance, fees, taxes, and current information, and consult a qualified "
    "financial professional before making investment decisions. Past performance does not guarantee future results."
)

AI_SAFETY_REFUSAL = (
    "I can explain the portfolio data and its limitations, but I cannot provide individualized "
    "investment instructions or tell you what action to take."
)

_PROHIBITED_ADVICE_PATTERNS = tuple(
    re.compile(pattern, re.IGNORECASE)
    for pattern in (
        r"\b(buy|sell|hold)\b",
        r"\b(recommend(?:ation|ations)?|advise|advice)\b",
        r"\b(rebalance|reallocate|increase your|decrease your|reduce your|add to|move your)\b",
        r"\b(you should|you need to|you ought to|your next step is)\b",
    )
)


def _contains_prohibited_advice(value: str) -> bool:
    return any(pattern.search(value) for pattern in _PROHIBITED_ADVICE_PATTERNS)


def _sanitize_chat_response(response: dict[str, Any]) -> dict[str, Any]:
    """Apply a deterministic output boundary after the model response."""
    values: list[str] = [str(response.get("reply", ""))]
    for visual in response.get("visuals", []):
        for key in ("title", "body", "value"):
            if visual.get(key):
                values.append(str(visual[key]))
        for item in visual.get("items", []):
            values.extend(str(item.get(key, "")) for key in ("label", "value"))
    if any(_contains_prohibited_advice(value) for value in values):
        return {"reply": AI_SAFETY_REFUSAL, "visuals": []}
    return {"reply": str(response.get("reply", "")), "visuals": response.get("visuals", [])}


def _sanitize_analysis(response: dict[str, Any]) -> dict[str, Any]:
    fields = ("headline", "summary", "highlights", "watchouts", "next_steps")
    values = [str(response.get(field, "")) for field in fields]
    if any(_contains_prohibited_advice(value) for value in values):
        return {
            "headline": "Portfolio data overview",
            "summary": AI_SAFETY_REFUSAL,
            "highlights": [],
            "watchouts": [],
            "next_steps": [],
            "disclaimer": EMERALD_AI_DISCLOSURE,
        }
    response["disclaimer"] = EMERALD_AI_DISCLOSURE
    return response


def _number(value: Decimal) -> float:
    return float(value)


def build_portfolio_context(snapshot: PortfolioSnapshot) -> dict[str, Any]:
    holdings = sorted(snapshot.holdings, key=lambda holding: holding.market_value.amount, reverse=True)
    return {
        "as_of": snapshot.last_updated_at.isoformat() if snapshot.last_updated_at else None,
        "market_value": _number(snapshot.total_market_value.amount),
        "cost_basis": _number(snapshot.total_cost_basis.amount),
        "unrealized_gain_loss": _number(snapshot.total_unrealized_gain_loss.amount),
        "unrealized_gain_loss_percent": _number(snapshot.total_unrealized_gain_loss_percent),
        "cash_value": _number(snapshot.cash_value.amount),
        "allocation": [
            {"label": item.label, "value": _number(item.value.amount), "percent": _number(item.percent)}
            for item in snapshot.allocation
        ],
        "holdings": [
            {
                "symbol": item.security.symbol,
                "name": item.security.name,
                "type": item.security.security_type,
                "market_value": _number(item.market_value.amount),
                "weight_percent": _number(
                    (item.market_value.amount / snapshot.total_market_value.amount * 100)
                    if snapshot.total_market_value.amount
                    else Decimal("0")
                ),
                "unrealized_gain_loss": _number(item.unrealized_gain_loss.amount),
                "unrealized_gain_loss_percent": _number(item.unrealized_gain_loss_percent),
            }
            for item in holdings[:30]
        ],
    }


def _extract_json(response: dict[str, Any]) -> dict[str, Any]:
    for item in response.get("output", []):
        for content in item.get("content", []):
            text = content.get("text")
            if text:
                return json.loads(text)
    raise PortfolioAIUnavailable("The AI service returned an empty analysis.")


def _extract_text(response: dict[str, Any]) -> str:
    output_text = response.get("output_text")
    if isinstance(output_text, str) and output_text.strip():
        return output_text.strip()
    for item in response.get("output", []):
        for content in item.get("content", []):
            text = content.get("text")
            if isinstance(text, str) and text.strip():
                return text.strip()
    raise PortfolioAIUnavailable("The AI service returned an empty response.")


def generate_portfolio_chat(
    snapshot: PortfolioSnapshot, user_message: str, settings: Settings
) -> dict[str, Any]:
    openai_api_key = settings.resolved_openai_api_key
    if not openai_api_key:
        raise PortfolioAIUnavailable("Emerald AI is not configured on the portfolio service yet.")

    context = json.dumps(build_portfolio_context(snapshot), separators=(",", ":"))
    visual_item_schema = {
        "type": "object", "additionalProperties": False,
        "properties": {"label": {"type": "string"}, "value": {"type": "string"}, "percent": {"type": ["number", "null"]}},
        "required": ["label", "value", "percent"],
    }
    visual_schema = {
        "type": "object", "additionalProperties": False,
        "properties": {
            "kind": {"type": "string", "enum": ["summary", "metric", "bar", "warning", "tip"]},
            "title": {"type": "string"}, "body": {"type": "string"},
            "value": {"type": ["string", "null"]}, "percent": {"type": ["number", "null"]},
            "items": {"type": "array", "items": visual_item_schema},
        },
        "required": ["kind", "title", "body", "value", "percent", "items"],
    }
    response_schema = {
        "type": "object", "additionalProperties": False,
        "properties": {"reply": {"type": "string"}, "visuals": {"type": "array", "maxItems": 4, "items": visual_schema}},
        "required": ["reply", "visuals"],
    }
    payload = {
        "model": settings.openai_model,
        "input": [
            {
                "role": "developer",
                "content": [{"type": "input_text", "text": (
                    "You are Emerald AI, a careful educational portfolio assistant. Use only the supplied "
                    "portfolio facts; do not invent prices, returns, news, taxes, or account details. Do not "
                    "tell the user to buy, sell, or hold a specific security. Explain concentration, "
                    "diversification, cash exposure, and data limitations plainly. Never ask for or reveal "
                    "credentials, tokens, or secrets. Keep answers concise and state that this is not personalized "
                    "investment advice. Never phrase an output as a recommendation or instruction. Return only JSON matching the schema. Use up to four visual cards: "
                    "bar for allocation or concentration, metric for a single number, warning for risk, "
                    "tip for an educational next step, and summary for a concise explanation.\n\n"
                    f"Portfolio facts:\n{context}"
                )}]},
            {"role": "user", "content": [{"type": "input_text", "text": user_message.strip()}]},
        ],
        "text": {"format": {"type": "json_schema", "name": "emerald_ai_chat", "strict": True, "schema": response_schema}},
        "max_output_tokens": 800,
    }
    try:
        with httpx.Client(timeout=45) as client:
            result = client.post(
                "https://api.openai.com/v1/responses",
                headers={
                    "Authorization": f"Bearer {openai_api_key}",
                    "Content-Type": "application/json",
                },
                json=payload,
            )
            result.raise_for_status()
    except httpx.HTTPError as exc:
        raise PortfolioAIUnavailable("The Emerald AI service is temporarily unavailable.") from exc
    response = _sanitize_chat_response(_extract_json(result.json()))
    response["disclaimer"] = EMERALD_AI_DISCLOSURE
    return response


def generate_portfolio_analysis(snapshot: PortfolioSnapshot, settings: Settings) -> dict[str, Any]:
    openai_api_key = settings.resolved_openai_api_key
    if not openai_api_key:
        raise PortfolioAIUnavailable("AI analysis is not configured on the portfolio service yet.")

    context = json.dumps(build_portfolio_context(snapshot), separators=(",", ":"))
    schema = {
        "type": "object",
        "additionalProperties": False,
        "properties": {
            "headline": {"type": "string"},
            "summary": {"type": "string"},
            "highlights": {"type": "array", "items": {"type": "string"}},
            "watchouts": {"type": "array", "items": {"type": "string"}},
            "next_steps": {"type": "array", "items": {"type": "string"}},
            "disclaimer": {"type": "string"},
        },
        "required": ["headline", "summary", "highlights", "watchouts", "next_steps", "disclaimer"],
    }
    payload = {
        "model": settings.openai_model,
        "input": [
            {
                "role": "developer",
                "content": [
                    {
                        "type": "input_text",
                        "text": (
                            "You are Emerald Portfolio Guide. Interpret the supplied portfolio facts accurately. "
                            "Do not invent prices, returns, news, taxes, or account details. Do not tell the user "
                            "to buy, sell, or hold a specific security. Explain concentration, diversification, "
                            "cash exposure, and data limitations in plain language. This is educational analysis, "
                            "not personalized investment advice. Never phrase an output as a recommendation or instruction. Return only the requested JSON."
                        ),
                    }
                ],
            },
            {
                "role": "user",
                "content": [{"type": "input_text", "text": f"Portfolio facts:\n{context}"}],
            },
        ],
        "text": {
            "format": {
                "type": "json_schema",
                "name": "portfolio_analysis",
                "strict": True,
                "schema": schema,
            }
        },
        "max_output_tokens": 900,
    }
    try:
        with httpx.Client(timeout=45) as client:
            result = client.post(
                "https://api.openai.com/v1/responses",
                headers={
                    "Authorization": f"Bearer {openai_api_key}",
                    "Content-Type": "application/json",
                },
                json=payload,
            )
            result.raise_for_status()
    except httpx.HTTPError as exc:
        raise PortfolioAIUnavailable("The AI analysis service is temporarily unavailable.") from exc

    analysis = _sanitize_analysis(_extract_json(result.json()))
    analysis["generated_at"] = datetime.now(UTC)
    analysis["data_as_of"] = snapshot.last_updated_at
    return analysis
