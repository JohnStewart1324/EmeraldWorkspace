"""User-authored merchant categorization helpers.

The fingerprint deliberately removes statement-specific framing (dates, card
suffixes, and punctuation) while retaining the merchant wording.  It is used
only inside a single checking account, so a user's correction never affects
another account or another user.
"""

import re

EXPENSE_CATEGORIES = frozenset(
    {
        "groceries",
        "gas",
        "eating_out",
        "retail",
        "travel",
        "bills_utilities",
        "housing",
        "rent",
        "healthcare",
        "entertainment",
        "fitness",
        "automotive",
        "transfer",
        "zelle",
        "cash_withdrawal",
        "taxes",
        "other",
    }
)

_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")
_LEADING_STATEMENT_TERMS = {
    "card",
    "purchase",
    "with",
    "pin",
    "debit",
    "credit",
    "payment",
    "online",
    "transaction",
    "tst",
    "py",
}
_TRAILING_STATEMENT_TERMS = {"card", "web", "id"}


def merchant_fingerprint(description: str) -> str:
    """Return a stable merchant key for similarly named statement entries."""
    tokens = [
        token
        for token in _NON_ALNUM_RE.sub(" ", description.lower()).split()
        if not any(character.isdigit() for character in token)
    ]
    while tokens and tokens[0] in _LEADING_STATEMENT_TERMS:
        tokens.pop(0)
    while tokens and tokens[-1] in _TRAILING_STATEMENT_TERMS:
        tokens.pop()
    return " ".join(tokens[:12])
