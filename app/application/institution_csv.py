from __future__ import annotations

import csv
import hashlib
import io
import re
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation

from app.application.ports import (
    InvestmentSyncResult,
    SyncedAccount,
    SyncedHolding,
    SyncedSecurity,
    SyncedTransaction,
)
from app.application.transaction_categories import categorize_checking_transaction

INSTITUTIONS = {
    "iq credit union": "IQ Credit Union",
    "iq credit": "IQ Credit Union",
    "iq-credit-union": "IQ Credit Union",
    "iqcu": "IQ Credit Union",
    # IQ Credit Union's web export uses a generic filename such as
    # "ExportedTransactions (2).csv" and does not include the institution name
    # in the CSV body.
    "exportedtransactions": "IQ Credit Union",
    "schwab": "Charles Schwab",
    "charles schwab": "Charles Schwab",
    "vanguard": "Vanguard",
    "etrade": "E*TRADE",
    "e-trade": "E*TRADE",
    "bank of america": "Bank of America",
    "bofa": "Bank of America",
    "wells fargo": "Wells Fargo",
    "capital one": "Capital One",
}
SUPPORTED_INSTITUTIONS = tuple(dict.fromkeys(INSTITUTIONS.values()))

_POSITION_FIELDS = {
    "symbol": ("symbol", "ticker", "ticker symbol"),
    "description": ("description", "security name", "name"),
    "account": ("account", "account number", "account #", "account id"),
    "quantity": ("quantity", "shares", "units"),
    "price": ("price", "last price", "share price"),
    "value": ("market value", "current value", "value", "total value"),
    "cost": ("cost basis", "cost basis total", "total cost"),
}
_TRANSACTION_FIELDS = {
    "date": ("date", "transaction date", "posted date", "posting date", "date posted", "trade date", "effective date"),
    "description": ("description", "transaction description", "memo", "details", "transaction", "merchant name"),
    "amount": ("amount", "transaction amount", "net amount", "amount ($)"),
    "debit": ("debit", "debit amount", "withdrawal", "withdrawals", "withdrawal amount"),
    "credit": ("credit", "credit amount", "deposit", "deposits", "deposit amount"),
    "balance": ("balance", "running balance", "available balance", "current balance", "balance ($)"),
    "account": ("account", "account number", "account #", "account no", "account id"),
    "account_type": ("account type", "type"),
}


def detect_institution_csv(file_name: str, content: str) -> str | None:
    haystack = f"{file_name}\n{content[:16000]}".lower().replace("_", " ")
    for marker, institution in INSTITUTIONS.items():
        if marker in haystack or marker.replace(" ", "-") in haystack:
            return institution
    return None


def parse_institution_csv(
    file_name: str,
    content: str,
    as_of: datetime | None = None,
    institution_name: str | None = None,
) -> InvestmentSyncResult:
    institution = institution_name or detect_institution_csv(file_name, content)
    if institution is not None:
        institution = next(
            (supported for supported in SUPPORTED_INSTITUTIONS if supported.lower() == institution.lower()),
            None,
        )
    if institution is None:
        raise ValueError("The CSV does not identify a supported institution.")
    rows = _rows(content)
    if not rows:
        raise ValueError("The CSV did not contain any data rows.")
    headers = set(rows[0])
    if _has_fields(headers, _TRANSACTION_FIELDS, ("date", "description")) and (
        _find(headers, _TRANSACTION_FIELDS["amount"])
        or _find(headers, _TRANSACTION_FIELDS["debit"])
        or _find(headers, _TRANSACTION_FIELDS["credit"])
    ):
        return _parse_transactions(institution, file_name, rows, as_of)
    if _has_fields(headers, _POSITION_FIELDS, ("symbol", "quantity", "value")):
        return _parse_positions(institution, rows, as_of)
    raise ValueError(
        f"Unsupported {institution} CSV layout. Export positions or transactions with headers."
    )


def _parse_positions(
    institution: str, rows: list[dict[str, str]], as_of: datetime | None
) -> InvestmentSyncResult:
    snapshot = as_of or datetime.now(UTC)
    accounts: dict[str, SyncedAccount] = {}
    securities: dict[str, SyncedSecurity] = {}
    holdings: list[SyncedHolding] = []
    for row in rows:
        account_id = _cell(row, _POSITION_FIELDS["account"]) or f"{institution}:default"
        symbol = _normalize(_cell(row, _POSITION_FIELDS["symbol"]))
        description = _cell(row, _POSITION_FIELDS["description"])
        if not symbol and not description:
            continue
        account_name = (
            f"{institution} {account_id}" if account_id.endswith("default") else institution
        )
        accounts[account_id] = SyncedAccount(
            provider_account_id=account_id,
            name=account_name,
            mask=account_id[-4:],
            account_type=_account_type(account_name),
            institution_name=institution,
            currency="USD",
        )
        security_id = symbol or _slug(description)
        securities[security_id] = SyncedSecurity(
            provider_security_id=security_id,
            symbol=symbol or security_id,
            name=description or symbol,
            security_type="equity",
            currency="USD",
        )
        quantity = _decimal(_cell(row, _POSITION_FIELDS["quantity"]))
        price = _decimal(_cell(row, _POSITION_FIELDS["price"]))
        value = _decimal(_cell(row, _POSITION_FIELDS["value"]))
        cost = _decimal(_cell(row, _POSITION_FIELDS["cost"]))
        if value == 0 and quantity and price:
            value = (quantity * price).quantize(Decimal("0.01"))
        if price == 0 and quantity:
            price = (value / quantity).quantize(Decimal("0.000001"))
        holdings.append(
            SyncedHolding(account_id, security_id, quantity, cost, value, price, snapshot)
        )
    if not holdings:
        raise ValueError(f"No holdings could be parsed from the {institution} CSV.")
    return InvestmentSyncResult(
        list(accounts.values()), list(securities.values()), holdings, [], snapshot
    )


def _parse_transactions(
    institution: str, file_name: str, rows: list[dict[str, str]], as_of: datetime | None
) -> InvestmentSyncResult:
    snapshot = as_of or datetime.now(UTC)
    account_id = _cell(rows[0], _TRANSACTION_FIELDS["account"])
    if not account_id:
        account_id = hashlib.sha256(f"{institution}:{file_name}".encode()).hexdigest()[:16]
    transactions: list[SyncedTransaction] = []
    latest_balance: Decimal | None = None
    latest_balance_date = None
    for index, row in enumerate(rows):
        trade_date = _date(_cell(row, _TRANSACTION_FIELDS["date"]))
        description = _cell(row, _TRANSACTION_FIELDS["description"])
        if trade_date is None or not description:
            continue
        amount = _decimal(_cell(row, _TRANSACTION_FIELDS["amount"]))
        if amount == 0:
            credit = _decimal(_cell(row, _TRANSACTION_FIELDS["credit"]))
            debit = _decimal(_cell(row, _TRANSACTION_FIELDS["debit"]))
            amount = abs(credit) - abs(debit)
        balance_text = _cell(row, _TRANSACTION_FIELDS["balance"])
        if balance_text:
            candidate_balance = _decimal(balance_text)
            if latest_balance_date is None or trade_date >= latest_balance_date:
                latest_balance = candidate_balance
                latest_balance_date = trade_date
        transaction_id = hashlib.sha256(
            f"{account_id}|{trade_date}|{description}|{amount}|{index}".encode()
        ).hexdigest()[:32]
        transactions.append(SyncedTransaction(
            f"{account_id}:{transaction_id}", account_id, None,
            "deposit" if amount >= 0 else "purchase",
            categorize_checking_transaction(description, "other", amount),
            trade_date, None, None, None, amount, Decimal("0"), description,
        ))
    if not transactions:
        raise ValueError(f"No transactions could be parsed from the {institution} CSV.")
    transactions.sort(key=lambda item: item.trade_date)
    balance = latest_balance if latest_balance is not None else sum(
        (item.amount for item in transactions), Decimal("0")
    )
    account = SyncedAccount(
        account_id,
        f"{institution} ••••{account_id[-4:]}",
        account_id[-4:],
        _transaction_account_type(_cell(rows[0], _TRANSACTION_FIELDS["account_type"])),
        institution,
        "USD",
        balance_current=balance,
    )
    security = SyncedSecurity(
        f"{account_id}:cash", "CASH", f"{institution} balance", "cash", "USD"
    )
    holding = SyncedHolding(
        account_id,
        security.provider_security_id,
        balance,
        balance,
        balance,
        Decimal("1"),
        snapshot,
    )
    return InvestmentSyncResult([account], [security], [holding], transactions, snapshot)


def _rows(content: str) -> list[dict[str, str]]:
    raw_rows = list(csv.reader(io.StringIO(content)))
    header_index = next((
        index for index, row in enumerate(raw_rows)
        if _looks_like_csv_header([_normalize_header(cell) for cell in row])
    ), None)
    if header_index is None:
        return []
    headers = [_normalize_header(cell) for cell in raw_rows[header_index]]
    return [
        {
            header: (row[index] if index < len(row) else "").strip()
            for index, header in enumerate(headers)
            if header
        }
        for row in raw_rows[header_index + 1:]
        if any((value or "").strip() for value in row)
    ]


def _looks_like_csv_header(headers: list[str]) -> bool:
    header_set = set(headers)
    transaction_header = _has_fields(header_set, _TRANSACTION_FIELDS, ("date", "description")) and (
        _find(header_set, _TRANSACTION_FIELDS["amount"])
        or _find(header_set, _TRANSACTION_FIELDS["debit"])
        or _find(header_set, _TRANSACTION_FIELDS["credit"])
    )
    position_header = _has_fields(header_set, _POSITION_FIELDS, ("symbol", "quantity", "value"))
    return bool(transaction_header or position_header)


def _has_fields(
    headers: set[str], fields: dict[str, tuple[str, ...]], required: tuple[str, ...]
) -> bool:
    return all(_find(headers, fields[key]) for key in required)


def _find(headers: set[str], aliases: tuple[str, ...]) -> str | None:
    return next((alias for alias in aliases if alias in headers), None)


def _cell(row: dict[str, str], aliases: tuple[str, ...]) -> str:
    key = _find(set(row), aliases)
    return row.get(key, "") if key else ""


def _normalize_header(value: str) -> str:
    return re.sub(r"\s+", " ", value.replace("\ufeff", "").strip().lower())


def _normalize(value: str) -> str:
    return value.strip().rstrip("*").upper()


def _decimal(value: str) -> Decimal:
    raw = (value or "").strip()
    parenthesized = raw.startswith("(") and raw.endswith(")")
    trailing_minus = raw.endswith("-")
    cleaned = re.sub(r"[^0-9.\-]", "", raw)
    try:
        amount = Decimal(cleaned) if cleaned and cleaned != "-" else Decimal("0")
        return -abs(amount) if parenthesized or trailing_minus else amount
    except InvalidOperation:
        return Decimal("0")


def _date(value: str):
    for fmt in ("%m/%d/%Y", "%Y-%m-%d", "%m/%d/%y"):
        try:
            return datetime.strptime(value.strip(), fmt).date()
        except ValueError:
            pass
    return None


def _slug(value: str) -> str:
    return re.sub(r"[^A-Z0-9]+", "_", value.upper()).strip("_") or "UNKNOWN"


def _account_type(name: str) -> str:
    lowered = name.lower()
    if "roth" in lowered:
        return "roth_ira"
    if "ira" in lowered:
        return "ira"
    if "401" in lowered:
        return "401k"
    return "brokerage"


def _transaction_account_type(value: str) -> str:
    normalized = value.lower().replace("-", " ")
    if "credit" in normalized:
        return "credit_card"
    if "saving" in normalized:
        return "savings"
    if "money market" in normalized:
        return "money_market"
    return "checking"
