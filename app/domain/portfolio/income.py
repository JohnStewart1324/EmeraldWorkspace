"""Recognize investment income (dividends, interest, fund distributions).

Sources describe income differently: Plaid uses subtypes such as
"qualified dividend" or "long-term capital gain"; Fidelity activity CSVs use
actions such as "DIVIDEND RECEIVED" and "INTEREST EARNED". Reinvestments are
purchases funded by that income and are never counted a second time.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from app.domain.common import Money

_INCOME_PATTERN = re.compile(
    r"dividend|interest|cap(?:ital)?[\s_-]*gain|distribution"
)
_NOT_INCOME_PATTERN = re.compile(
    r"reinvest|margin|interest[\s_-]*charge|fee|withholding|return[\s_-]*of[\s_-]*capital"
    r"|bought|sold|purchase|redemption"
)
_TRADE_TYPES = frozenset({"buy", "sell", "transfer", "deposit", "withdrawal", "fee", "tax"})


@dataclass(frozen=True)
class MonthlyIncome:
    month: date  # first day of the month
    amount: Money


def is_investment_income(transaction_type: str, description: str) -> bool:
    kind = (transaction_type or "").strip().lower()
    if kind in _TRADE_TYPES:
        return False
    text = f"{kind} {(description or '').lower()}"
    return bool(_INCOME_PATTERN.search(text)) and not _NOT_INCOME_PATTERN.search(text)


def income_amount(provider: str, amount: Decimal) -> Decimal:
    """Return income as a positive number regardless of the source's sign convention.

    Plaid records cash credited to the account as a negative amount; imported
    brokerage statements record it as positive.
    """
    normalized = (provider or "").strip().lower()
    is_plaid = normalized == "fidelity_access" or "plaid" in normalized
    return -amount if is_plaid else amount
