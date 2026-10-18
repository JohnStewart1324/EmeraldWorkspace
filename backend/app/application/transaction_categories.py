import re
from decimal import Decimal

from app.application.merchant_category_seed import SEEDED_MERCHANT_CATEGORIES

_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")

_CHECKING_TRANSFER_TERMS = (
    "transfer from",
    "transfer to",
    "online transfer",
    "xfer",
    "payment to",
    "payment from",
    "wire",
    "moneyline",
    "fid bkg",
    "venmo",
    "ach",
    "real time transfer",
)


def categorize_checking_transaction(description: str, row_type: str, amount: Decimal) -> str:
    normalized = _normalize_text(f"{description} {row_type}")

    if _text_contains_term(normalized, "zelle"):
        return "zelle"

    if amount > 0:
        if _is_checking_transfer(normalized):
            return "transfer"
        if any(word in normalized for word in ("payroll", "salary", "direct dep", "deposit")):
            return "income"
        if any(word in normalized for word in ("refund", "reversal", "return")):
            return "refund"
        return "credit"

    seeded_category = _category_from_seeded_merchants(normalized)
    if seeded_category is not None:
        return seeded_category

    category_rules = (
        ("groceries", ("grocery", "whole foods", "trader joe", "safeway", "kroger", "costco")),
        ("gas", ("shell", "chevron", "exxon", "76", "fuel", "gas station")),
        (
            "eating_out",
            (
                "restaurant",
                "cafe",
                "coffee",
                "doordash",
                "uber eats",
                "grubhub",
                "mcdonald",
                "chipotle",
            ),
        ),
        ("retail", ("amazon", "target", "walmart", "best buy", "nike", "retail")),
        ("travel", ("airlines", "hotel", "marriott", "hilton", "airbnb", "uber", "lyft")),
        (
            "bills_utilities",
            ("electric", "water", "internet", "utility", "verizon", "at&t", "xfinity"),
        ),
        ("housing", ("rent", "mortgage", "property", "village")),
        ("healthcare", ("pharmacy", "cvs", "walgreens", "medical", "dental", "vision")),
        ("entertainment", ("netflix", "spotify", "movie", "theater", "ticketmaster")),
        ("cash_withdrawal", ("atm", "withdrawal", "cash")),
        ("transfer", _CHECKING_TRANSFER_TERMS),
    )
    for category, keywords in category_rules:
        if any(_text_contains_term(normalized, keyword) for keyword in keywords):
            return category
    return "other"


def _is_checking_transfer(normalized: str) -> bool:
    return any(_text_contains_term(normalized, term) for term in _CHECKING_TRANSFER_TERMS)


def _text_contains_term(normalized: str, term: str) -> bool:
    normalized_term = _normalize_text(term)
    if not normalized_term:
        return False
    if " " in normalized_term:
        return normalized_term in normalized
    return (
        re.search(
            rf"(?<![a-z0-9]){re.escape(normalized_term)}(?![a-z0-9])",
            normalized,
        )
        is not None
    )


def _category_from_seeded_merchants(normalized_description: str) -> str | None:
    for merchant_pattern, category in SEEDED_MERCHANT_CATEGORIES:
        if category == "transfer" and _text_contains_term(normalized_description, "zelle"):
            continue
        if _text_contains_term(normalized_description, merchant_pattern):
            return category
    return None


def _normalize_text(value: str) -> str:
    normalized = _NON_ALNUM_RE.sub(" ", value.lower())
    return " ".join(normalized.split())
