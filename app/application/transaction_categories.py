import re
from decimal import Decimal

from app.application.merchant_category_seed import SEEDED_MERCHANT_CATEGORIES

_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")
_UNSORTED_CATEGORIES = frozenset({"", "other", "personal"})

# Plaid's Personal Finance Category values are stored on linked transactions
# using their uppercase provider names. Map them to Emerald's category keys so
# historical linked data does not fall through to the Personal label.
_PLAID_CATEGORY_MAP = {
    "FOOD_AND_DRINK": "eating_out",
    "GENERAL_MERCHANDISE": "retail",
    "GENERAL_SERVICES": "other",
    "GOVERNMENT_AND_NON_PROFIT": "other",
    "HOME_IMPROVEMENT": "housing",
    "LOAN_PAYMENTS": "housing",
    "MEDICAL": "healthcare",
    "PERSONAL_CARE": "other",
    "RENT_AND_UTILITIES": "bills_utilities",
    "TRANSFER_IN": "transfer",
    "TRANSFER_OUT": "transfer",
    "TRAVEL": "travel",
    "TRANSPORTATION": "travel",
    "ENTERTAINMENT": "entertainment",
    "BANK_FEES": "bills_utilities",
    "INCOME": "income",
}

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

_TAX_TERMS = (
    "tax",
    "taxes",
    "tax payment",
    "tax pymt",
    "taxpymt",
    "tax refund",
    "tax return",
    "tax withholding",
    "tax service",
    "irs",
    "eftps",
    "franchise tax",
    "property tax",
    "income tax",
    "estimated tax",
    "quarterly tax",
    "sales tax",
    "use tax",
    "state tax",
    "county tax",
    "city tax",
    "tax board",
)

_GAS_STATION_TERMS = (
    "gas station",
    "fuel station",
    "arco",
    "ampm",
    "circle k",
    "chevron",
    "shell",
    "exxon",
    "mobil",
    "valero",
    "speedway",
    "marathon",
    "sunoco",
    "bp",
    "phillips 66",
    "76 station",
    "costco gas",
    "sams club fuel",
)

_RENT_TERMS = (
    "rent",
    "rent payment",
    "rental payment",
    "property management",
    "apartment rent",
    "apartment homes",
    "leasing",
    "lease payment",
)

_HOUSING_TERMS = (
    "mortgage",
    "property tax",
    "hoa",
    "homeowners association",
    "village",
)

_UTILITY_TERMS = (
    "electric",
    "electricity",
    "water utility",
    "sewer",
    "trash service",
    "waste management",
    "internet",
    "utility",
    "verizon",
    "at&t",
    "xfinity",
    "southern california edison",
    "edison",
)

GROCERY_TERMS = (
    "grocery",
    "groceries",
    "supermarket",
    "super market",
    "neighborhood market",
    "farmers market",
    "farmer market",
    "seafood market",
    "food market",
    "food 4 less",
    "food4less",
    "foods co",
    "food lion",
    "whole foods",
    "trader joes",
    "trader joe",
    "safeway",
    "kroger",
    "ralphs",
    "vons",
    "pavilions",
    "aldi",
    "lidl",
    "publix",
    "wegmans",
    "heb",
    "meijer",
    "costco",
    "sams club",
    "sam s club",
    "winco",
    "instacart",
    "amazon fresh",
    "bristol farms",
    "gelsons",
    "grocery outlet",
    "h mart",
    "market basket",
    "smart final",
    "sprouts",
    "stater bros",
    "super king",
    "99 ranch",
    "cardenas",
    "el super",
    "northgate",
    "vallarta",
    "foods",
    "market",
)

DINING_TERMS = (
    "restaurant",
    "resto",
    "eatery",
    "diner",
    "cantina",
    "tavern",
    "pub",
    "taproom",
    "gastropub",
    "food truck",
    "food",
    "kitchen",
    "bakery",
    "bagel",
    "donut",
    "donuts",
    "pastry",
    "patisserie",
    "cafe",
    "coffee",
    "espresso",
    "starbucks",
    "dutch bros",
    "dunkin",
    "boba",
    "tea",
    "matcha",
    "smoothie",
    "juice",
    "ice cream",
    "gelato",
    "yogurt",
    "fro yo",
    "taco",
    "tacos",
    "taqueria",
    "burrito",
    "pizza",
    "pizzeria",
    "sushi",
    "ramen",
    "pho",
    "poke",
    "noodle",
    "dumpling",
    "hibachi",
    "teriyaki",
    "izakaya",
    "burger",
    "sandwich",
    "deli",
    "grill",
    "barbecue",
    "bbq",
    "brewery",
    "brewhouse",
    "brewpub",
    "brew works",
    "brew co",
    "brew",
    "bistro",
    "steakhouse",
    "steak",
    "seafood",
    "mexican",
    "italian",
    "thai",
    "chinese",
    "indian",
    "mediterranean",
    "breakfast",
    "brunch",
    "waffle",
    "pancake",
    "chicken",
    "wings",
    "wingstop",
    "fried chicken",
    "bar and grill",
    "bar grill",
    "sports bar",
    "wine bar",
    "bj s",
    "bjs",
    "doordash",
    "uber eats",
    "grubhub",
    "postmates",
    "eats",
    "mcdonald",
    "chipotle",
    "panera",
    "panda express",
    "in n out",
    "chick fil a",
    "raising canes",
    "popeyes",
    "kfc",
    "wendys",
    "wendy s",
    "jack in the box",
    "el pollo",
    "five guys",
    "shake shack",
    "whataburger",
    "culvers",
    "arbys",
    "arby s",
    "sonic",
    "dairy queen",
    "little caesars",
    "dominos",
    "papa johns",
    "papa john",
    "jersey mikes",
    "subway",
    "cava",
    "sweetgreen",
    "cafe rio",
    "din tai fung",
)


def categorize_checking_transaction(description: str, row_type: str, amount: Decimal) -> str:
    normalized = _normalize_text(f"{description} {row_type}")

    if _is_tax_transaction(normalized):
        return "taxes"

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

    # High-confidence categories run before the broad merchant dictionary. This
    # prevents entries such as Costco Gas from being classified as groceries and
    # keeps rent/property payments distinct from general housing expenses.
    category_rules = (
        ("gas", _GAS_STATION_TERMS),
        ("rent", _RENT_TERMS),
        ("housing", _HOUSING_TERMS),
        ("bills_utilities", _UTILITY_TERMS),
        ("groceries", GROCERY_TERMS),
        ("eating_out", DINING_TERMS),
        ("retail", ("amazon", "target", "walmart", "best buy", "nike", "retail")),
        ("travel", ("airlines", "hotel", "marriott", "hilton", "airbnb", "uber", "lyft")),
        ("healthcare", ("pharmacy", "cvs", "walgreens", "medical", "dental", "vision")),
        ("entertainment", ("netflix", "spotify", "movie", "theater", "ticketmaster")),
        ("cash_withdrawal", ("atm", "withdrawal", "cash")),
        ("transfer", _CHECKING_TRANSFER_TERMS),
    )
    for category, keywords in category_rules:
        if any(_text_contains_term(normalized, keyword) for keyword in keywords):
            return category
    if seeded_category is not None:
        return seeded_category
    return "other"


def resolve_checking_category(
    description: str,
    row_type: str,
    amount: Decimal,
    stored_category: str | None,
) -> str | None:
    """Keep explicit categories; re-score leftover Personal rows with current rules."""
    stored_original = (stored_category or "").strip() or None
    stored = stored_original.lower() if stored_original else None
    normalized = _normalize_text(f"{description} {row_type}")
    if _is_tax_transaction(normalized):
        return "taxes"
    plaid_category = _PLAID_CATEGORY_MAP.get((stored_category or "").strip().upper())
    if plaid_category:
        detected = categorize_checking_transaction(description, row_type, amount)
        return detected if detected != "other" else plaid_category
    if stored not in _UNSORTED_CATEGORIES:
        # Built-in keys are already lowercase. Custom user labels retain their
        # original casing so they continue to match the label created in the UI.
        return stored_original
    return categorize_checking_transaction(description, row_type, amount)


def _is_checking_transfer(normalized: str) -> bool:
    return any(_text_contains_term(normalized, term) for term in _CHECKING_TRANSFER_TERMS)


def _is_tax_transaction(normalized: str) -> bool:
    return any(_text_contains_term(normalized, term) for term in _TAX_TERMS)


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


def _collapse_possessives(normalized: str) -> str:
    collapsed: list[str] = []
    for token in normalized.split():
        if token == "s" and collapsed and len(collapsed[-1]) > 1:
            collapsed[-1] = f"{collapsed[-1]}s"
        else:
            collapsed.append(token)
    return " ".join(collapsed)


def _normalize_text(value: str) -> str:
    normalized = _NON_ALNUM_RE.sub(" ", value.lower())
    return _collapse_possessives(" ".join(normalized.split()))
