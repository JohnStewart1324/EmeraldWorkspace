from __future__ import annotations

import csv
import hashlib
import io
import re
from dataclasses import replace
from datetime import UTC, date, datetime, time
from decimal import Decimal, InvalidOperation

from app.application.ports import (
    InvestmentSyncResult,
    SyncedAccount,
    SyncedHolding,
    SyncedSecurity,
    SyncedTransaction,
)
from app.application.transaction_categories import categorize_checking_transaction

_MONEY_RE = re.compile(r"[^0-9.\-()]")


def detect_chase_csv(content: str) -> bool:
    headers = _read_headers(content)
    normalized = {_normalize_header(header) for header in headers}
    required = {"posting date", "description", "amount"}
    has_balance = "balance" in normalized or "running balance" in normalized
    return required <= normalized and has_balance


def extract_chase_date_range(content: str) -> tuple[datetime, datetime] | None:
    rows = _read_rows(content)
    dates = [
        _parse_date(_cell(row, "posting date", "transaction date"))
        for row in rows
    ]
    resolved = sorted(day for day in dates if day is not None)
    if not resolved:
        return None
    return (
        datetime.combine(resolved[0], time.min, tzinfo=UTC),
        datetime.combine(resolved[-1], time.min, tzinfo=UTC),
    )


def parse_chase_csv(
    content: str,
    file_name: str,
    as_of: datetime | None = None,
) -> InvestmentSyncResult:
    rows = _read_rows(content)
    if not rows:
        raise ValueError("The CSV file did not contain any Chase checking rows.")

    account_identifier = _infer_account_identifier(rows, file_name)
    account_name = _infer_account_name(rows, account_identifier)
    account = SyncedAccount(
        provider_account_id=account_identifier,
        name=account_name,
        mask=account_identifier[-4:] if len(account_identifier) >= 4 else account_identifier,
        account_type=_deposit_account_type(account_name),
        institution_name="Chase",
        currency="USD",
    )
    cash_security = SyncedSecurity(
        provider_security_id=f"{account_identifier}:cash",
        symbol="CASH",
        name=f"{account_name} Cash",
        security_type="cash",
        currency="USD",
    )

    parsed_rows: list[tuple[date, SyncedTransaction, Decimal | None]] = []
    for row in rows:
        trade_date = _parse_date(_cell(row, "posting date", "transaction date"))
        description = _cell(row, "description")
        amount = _money(_cell(row, "amount"))
        if trade_date is None or not description:
            continue

        row_type = _cell(row, "type", "details").lower().replace(" ", "_") or "checking_activity"
        running_balance = _money_or_none(_cell(row, "balance", "running balance"))
        check_number = _cell(row, "check or slip #", "check_or_slip_#")
        transaction_id = hashlib.sha256(
            "|".join(
                [
                    account_identifier,
                    trade_date.isoformat(),
                    description,
                    str(amount),
                    row_type,
                    check_number,
                ]
            ).encode("utf-8")
        ).hexdigest()[:32]

        transaction = SyncedTransaction(
            provider_transaction_id=transaction_id,
            provider_account_id=account_identifier,
            provider_security_id=None,
            transaction_type=row_type,
            category=categorize_checking_transaction(description, row_type, amount),
            trade_date=trade_date,
            settle_date=None,
            quantity=None,
            price=None,
            amount=amount,
            fees=Decimal("0"),
            description=description,
        )
        parsed_rows.append((trade_date, transaction, running_balance))

    if not parsed_rows:
        raise ValueError("No Chase transactions could be parsed from the CSV file.")

    # The current balance is the running balance after the most recent
    # transaction. Within one day only the file order says which came last:
    # Chase lists newest first, but files may also be oldest first.
    file_order = [(trade_date, balance) for trade_date, _, balance in parsed_rows]
    newest_first = file_order[0][0] >= file_order[-1][0]
    latest_date = max(trade_date for trade_date, _ in file_order)
    latest_day_balances = [balance for trade_date, balance in file_order if trade_date == latest_date and balance is not None]
    latest_balance = (
        (latest_day_balances[0] if newest_first else latest_day_balances[-1])
        if latest_day_balances
        else next((balance for _, balance in sorted(file_order, key=lambda item: item[0], reverse=True) if balance is not None), None)
    )
    parsed_rows.sort(key=lambda item: (item[0], item[1].provider_transaction_id))
    if latest_balance is None:
        latest_balance = sum(
            (transaction.amount for _, transaction, _ in parsed_rows),
            Decimal("0"),
        )

    holding = SyncedHolding(
        provider_account_id=account_identifier,
        provider_security_id=cash_security.provider_security_id,
        quantity=latest_balance,
        cost_basis=latest_balance,
        market_value=latest_balance,
        price=Decimal("1"),
        as_of=datetime.combine(latest_date, time.min, tzinfo=UTC),
    )
    # The account's current balance is the statement's latest running balance;
    # without it the account shows $0 and checking totals ignore it.
    account = replace(account, balance_current=latest_balance)

    synced_at = as_of or holding.as_of
    return InvestmentSyncResult(
        accounts=[account],
        securities=[cash_security],
        holdings=[holding],
        transactions=[transaction for _, transaction, _ in parsed_rows],
        synced_at=synced_at,
    )


def _read_headers(content: str) -> list[str]:
    reader = csv.reader(io.StringIO(content))
    for row in reader:
        if row and any(cell.strip() for cell in row):
            return row
    return []


def _read_rows(content: str) -> list[dict[str, str]]:
    reader = csv.DictReader(io.StringIO(content))
    if reader.fieldnames is None:
        return []

    rows: list[dict[str, str]] = []
    for raw_row in reader:
        if not any((value or "").strip() for value in raw_row.values()):
            continue
        rows.append(
            {
                _normalize_header(key): (value or "").strip()
                for key, value in raw_row.items()
                if key
            }
        )
    return rows


def _normalize_header(value: str) -> str:
    return value.replace("\ufeff", "").strip().lower()


def _cell(row: dict[str, str], *keys: str) -> str:
    for key in keys:
        if row.get(key):
            return row[key].strip()
    return ""


def _parse_date(value: str) -> date | None:
    if not value:
        return None
    for fmt in ("%m/%d/%Y", "%m/%d/%y", "%Y-%m-%d"):
        try:
            return datetime.strptime(value, fmt).date()
        except ValueError:
            continue
    return None


def _money(value: str) -> Decimal:
    normalized = value.strip()
    if not normalized:
        return Decimal("0")
    negative = normalized.startswith("(") and normalized.endswith(")")
    cleaned = _MONEY_RE.sub("", normalized)
    if not cleaned or cleaned == "-":
        return Decimal("0")
    try:
        amount = Decimal(cleaned)
    except InvalidOperation:
        return Decimal("0")
    return -amount if negative and amount > 0 else amount


def _money_or_none(value: str) -> Decimal | None:
    if not value.strip():
        return None
    return _money(value)


def _infer_account_identifier(rows: list[dict[str, str]], file_name: str) -> str:
    for row in rows:
        number = _cell(row, "account number", "account", "account #", "account no.")
        if number:
            normalized = re.sub(r"[^0-9A-Za-z]", "", number)
            if normalized:
                return f"CHASE-{normalized[-8:]}"

    raise ValueError(
        f"{file_name} does not include a Chase account number. "
        "Export the CSV with an account number column, or import a Chase statement PDF."
    )


def _deposit_account_type(account_name: str) -> str:
    """Chase exports checking and savings in one format; the account name tells them apart."""
    normalized = account_name.lower()
    if "money market" in normalized:
        return "money_market"
    if "saving" in normalized:
        return "savings"
    return "checking"


def _infer_account_name(rows: list[dict[str, str]], account_identifier: str) -> str:
    for row in rows:
        account_name = _cell(row, "account name", "account type")
        if account_name:
            return account_name
    return f"Chase Checking {account_identifier[-4:]}"
