from __future__ import annotations

import csv
import hashlib
import io
import re
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal, InvalidOperation
from enum import StrEnum

from app.application.ports import (
    InvestmentSyncResult,
    SyncedAccount,
    SyncedHolding,
    SyncedSecurity,
    SyncedTransaction,
)
from app.core.time import eastern_date


class FidelityCsvKind(StrEnum):
    POSITIONS = "positions"
    ACTIVITY = "activity"
    UNKNOWN = "unknown"


@dataclass(frozen=True)
class ParsedFidelityCsv:
    kind: FidelityCsvKind
    result: InvestmentSyncResult


_MONEY_RE = re.compile(r"[^0-9.\-]")
_PERCENT_RE = re.compile(r"[^0-9.\-]")


def detect_fidelity_csv_kind(content: str) -> FidelityCsvKind:
    headers = _read_headers(content)
    normalized = {_normalize_header(header) for header in headers}
    if {"account number", "symbol", "quantity", "current value"} <= normalized:
        return FidelityCsvKind.POSITIONS
    if {"run date", "action", "amount"} <= normalized or {"run date", "account", "action"} <= normalized:
        return FidelityCsvKind.ACTIVITY
    return FidelityCsvKind.UNKNOWN


_DOWNLOAD_DATE_RE = re.compile(
    r"date downloaded\s*:?\s*(\d{1,2}/\d{1,2}/\d{2,4})",
    re.IGNORECASE,
)

_FILENAME_DATE_RE = re.compile(
    r"(?<!\d)(?:(20\d{2})[-_]?(\d{2})[-_]?(\d{2})|"
    r"(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|"
    r"jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|"
    r"dec(?:ember)?)[-_ ](\d{1,2})[-_ ](20\d{2}))(?!\d)",
    re.IGNORECASE,
)
_MONTHS = {
    "jan": 1, "january": 1, "feb": 2, "february": 2, "mar": 3, "march": 3,
    "apr": 4, "april": 4, "may": 5, "jun": 6, "june": 6, "jul": 7, "july": 7,
    "aug": 8, "august": 8, "sep": 9, "september": 9, "oct": 10, "october": 10,
    "nov": 11, "november": 11, "dec": 12, "december": 12,
}


def extract_download_date(content: str) -> datetime | None:
    match = _DOWNLOAD_DATE_RE.search(content)
    if not match:
        return None
    parsed = _parse_date(match.group(1))
    if parsed is None:
        return None
    return datetime.combine(parsed, datetime.min.time(), tzinfo=UTC)


def extract_fidelity_filename_date(file_name: str) -> datetime | None:
    """Use a dated Fidelity export filename when its footer is unavailable."""
    match = _FILENAME_DATE_RE.search(file_name)
    if not match:
        return None
    if match.group(1):
        year, month, day = (int(match.group(index)) for index in (1, 2, 3))
    else:
        month = _MONTHS[match.group(4).lower()]
        day = int(match.group(5))
        year = int(match.group(6))
    return datetime(year, month, day, tzinfo=UTC)


def parse_fidelity_csv(content: str, as_of: datetime | None = None) -> ParsedFidelityCsv:
    kind = detect_fidelity_csv_kind(content)
    snapshot_at = as_of or extract_download_date(content) or datetime.now(UTC)
    if kind == FidelityCsvKind.POSITIONS:
        return ParsedFidelityCsv(
            kind=kind,
            result=parse_fidelity_positions_csv(content, as_of=snapshot_at),
        )
    if kind == FidelityCsvKind.ACTIVITY:
        return ParsedFidelityCsv(
            kind=kind,
            result=parse_fidelity_activity_csv(content, as_of=snapshot_at),
        )
    raise ValueError("Unsupported CSV format. Export positions or activity history from Fidelity.")


def parse_fidelity_positions_csv(content: str, as_of: datetime | None = None) -> InvestmentSyncResult:
    rows = _read_data_rows(content)
    if not rows:
        raise ValueError("The CSV file did not contain any Fidelity position rows.")

    synced_at = as_of or extract_download_date(content) or datetime.now(UTC)
    accounts: dict[str, SyncedAccount] = {}
    securities: dict[str, SyncedSecurity] = {}
    holdings: list[SyncedHolding] = []

    for row in rows:
        account_number = _cell(row, "account number")
        symbol = _normalize_symbol(_cell(row, "symbol"))
        description = _cell(row, "description")
        if not account_number or (not symbol and not description):
            continue

        account_name = _cell(row, "account name") or f"Fidelity {account_number}"
        account_key = account_number
        accounts[account_key] = SyncedAccount(
            provider_account_id=account_key,
            name=account_name,
            mask=account_number[-4:] if len(account_number) >= 4 else account_number,
            account_type=_infer_account_type(account_name),
            institution_name="Fidelity",
            currency="USD",
        )

        security_key = symbol or _slug(description)
        security_type = _infer_security_type(symbol, description, _cell(row, "type"))
        securities[security_key] = SyncedSecurity(
            provider_security_id=security_key,
            symbol=symbol or security_key,
            name=description or symbol or security_key,
            security_type=security_type,
            currency="USD",
        )

        quantity = _decimal(_cell(row, "quantity"), default=Decimal("0"))
        price = _money(_cell(row, "last price"))
        market_value = _money(_cell(row, "current value"))
        cost_basis = _money(_cell(row, "cost basis", "cost basis total"))

        if market_value == 0 and quantity and price:
            market_value = (quantity * price).quantize(Decimal("0.01"))
        if cost_basis == 0:
            cost_basis_per_share = _money(_cell(row, "cost basis per share", "average cost basis"))
            if cost_basis_per_share and quantity:
                cost_basis = (quantity * cost_basis_per_share).quantize(Decimal("0.01"))
        if price == 0 and quantity:
            price = (market_value / quantity).quantize(Decimal("0.000001"))

        daily_gain_loss = _money_signed(_cell(row, "today's gain/loss dollar", "todays gain/loss dollar"))
        daily_gain_loss_percent = _percent(
            _cell(row, "today's gain/loss percent", "todays gain/loss percent")
        )

        holdings.append(
            SyncedHolding(
                provider_account_id=account_key,
                provider_security_id=security_key,
                quantity=quantity,
                cost_basis=cost_basis,
                market_value=market_value,
                price=price,
                as_of=synced_at,
                daily_gain_loss=daily_gain_loss,
                daily_gain_loss_percent=daily_gain_loss_percent,
            )
        )

    if not holdings:
        raise ValueError("No holdings could be parsed from the Fidelity positions CSV.")

    return InvestmentSyncResult(
        accounts=list(accounts.values()),
        securities=list(securities.values()),
        holdings=holdings,
        transactions=[],
        synced_at=synced_at,
    )


def parse_fidelity_activity_csv(content: str, as_of: datetime | None = None) -> InvestmentSyncResult:
    rows = _read_data_rows(content)
    if not rows:
        raise ValueError("The CSV file did not contain any Fidelity activity rows.")

    synced_at = as_of or extract_download_date(content) or datetime.now(UTC)
    accounts: dict[str, SyncedAccount] = {}
    securities: dict[str, SyncedSecurity] = {}
    transactions: list[SyncedTransaction] = []

    for row in rows:
        account_number = _cell(row, "account")
        action = _cell(row, "action")
        amount_raw = _cell(row, "amount")
        if not account_number or not action:
            continue

        account_name = f"Fidelity {account_number}"
        accounts[account_number] = SyncedAccount(
            provider_account_id=account_number,
            name=account_name,
            mask=account_number[-4:] if len(account_number) >= 4 else account_number,
            account_type="brokerage",
            institution_name="Fidelity",
            currency="USD",
        )

        symbol = _normalize_symbol(_cell(row, "symbol"))
        description = _cell(row, "description")
        security_key: str | None = None
        if symbol:
            security_key = symbol
            securities[security_key] = SyncedSecurity(
                provider_security_id=security_key,
                symbol=symbol,
                name=description or symbol,
                security_type=_infer_security_type(symbol, description, _cell(row, "type")),
                currency="USD",
            )
        elif description:
            security_key = _slug(description)
            securities[security_key] = SyncedSecurity(
                provider_security_id=security_key,
                # securities.symbol is VARCHAR(32); Postgres rejects longer values
                # such as ELECTRONIC_FUNDS_TRANSFER_RECEIVED (SQLite silently allows them).
                symbol=security_key[:32],
                name=description,
                security_type="unknown",
                currency="USD",
            )

        trade_date = _parse_date(_cell(row, "run date"))
        settle_date = _parse_date(_cell(row, "settlement date"))
        quantity = _decimal_or_none(_cell(row, "quantity"))
        price = _decimal_or_none(_money_raw(_cell(row, "price")))
        amount = _money(amount_raw)
        commission = _money(_cell(row, "commission"))
        fees = _money(_cell(row, "fees"))
        total_fees = (commission + fees).quantize(Decimal("0.01"))

        transaction_id = hashlib.sha256(
            "|".join(
                [
                    account_number,
                    action,
                    symbol,
                    description,
                    _cell(row, "run date"),
                    _cell(row, "quantity"),
                    amount_raw,
                ]
            ).encode("utf-8")
        ).hexdigest()[:32]

        transactions.append(
            SyncedTransaction(
                provider_transaction_id=transaction_id,
                provider_account_id=account_number,
                provider_security_id=security_key,
                transaction_type=action.lower().replace(" ", "_"),
                category=None,
                trade_date=trade_date or eastern_date(),
                settle_date=settle_date,
                quantity=quantity,
                price=price,
                amount=amount,
                fees=total_fees,
                description=description or action,
            )
        )

    if not transactions:
        raise ValueError("No transactions could be parsed from the Fidelity activity CSV.")

    return InvestmentSyncResult(
        accounts=list(accounts.values()),
        securities=list(securities.values()),
        holdings=[],
        transactions=transactions,
        synced_at=synced_at,
    )


def _read_headers(content: str) -> list[str]:
    reader = csv.reader(io.StringIO(content))
    for row in reader:
        if row and any(cell.strip() for cell in row):
            return row
    return []


def _read_data_rows(content: str) -> list[dict[str, str]]:
    reader = csv.DictReader(io.StringIO(content))
    if reader.fieldnames is None:
        return []

    rows: list[dict[str, str]] = []
    for raw_row in reader:
        if not any((value or "").strip() for value in raw_row.values()):
            continue
        row = {_normalize_header(key): (value or "").strip() for key, value in raw_row.items() if key}
        first_value = next(iter(row.values()), "")
        if first_value.startswith('"') or first_value.lower().startswith("the data and information"):
            continue
        if row.get("account number", "").startswith('"') or row.get("account", "").startswith('"'):
            continue
        rows.append(row)
    return rows


def _normalize_header(value: str) -> str:
    return value.replace("\ufeff", "").strip().lower()


def _cell(row: dict[str, str], *keys: str) -> str:
    for key in keys:
        if key in row and row[key]:
            return row[key].strip()
    return ""


def _money_raw(value: str) -> str:
    return _MONEY_RE.sub("", value or "")


def _money(value: str, default: Decimal = Decimal("0")) -> Decimal:
    cleaned = _money_raw(value)
    if not cleaned or cleaned == "-":
        return default
    try:
        return Decimal(cleaned)
    except InvalidOperation:
        return default


def _money_signed(value: str) -> Decimal | None:
    if not value or not value.strip() or value.strip() == "-":
        return None
    cleaned = _money_raw(value)
    if not cleaned or cleaned in {"-", ""}:
        return None
    try:
        return Decimal(cleaned)
    except InvalidOperation:
        return None


def _percent(value: str) -> Decimal | None:
    cleaned = _PERCENT_RE.sub("", value or "")
    if not cleaned or cleaned == "-":
        return None
    try:
        return Decimal(cleaned)
    except InvalidOperation:
        return None


def _decimal(value: str, default: Decimal | None = None) -> Decimal:
    cleaned = _MONEY_RE.sub("", value or "")
    if not cleaned or cleaned == "-":
        return default if default is not None else Decimal("0")
    try:
        return Decimal(cleaned)
    except InvalidOperation:
        return default if default is not None else Decimal("0")


def _decimal_or_none(value: str) -> Decimal | None:
    cleaned = _MONEY_RE.sub("", value or "")
    if not cleaned or cleaned == "-":
        return None
    try:
        return Decimal(cleaned)
    except InvalidOperation:
        return None


def _parse_date(value: str) -> date | None:
    if not value:
        return None
    for fmt in ("%m/%d/%Y", "%Y-%m-%d", "%m/%d/%y"):
        try:
            return datetime.strptime(value.strip(), fmt).date()
        except ValueError:
            continue
    return None


def _slug(value: str) -> str:
    slug = re.sub(r"[^A-Z0-9]+", "_", value.upper()).strip("_")
    return slug or "UNKNOWN"


def _normalize_symbol(symbol: str) -> str:
    return symbol.strip().rstrip("*").upper()


def _infer_account_type(account_name: str) -> str:
    lowered = account_name.lower()
    if "roth" in lowered:
        return "roth_ira"
    if "ira" in lowered:
        return "ira"
    if "401" in lowered:
        return "401k"
    if "hsa" in lowered:
        return "hsa"
    return "brokerage"


def _infer_security_type(symbol: str, description: str, type_value: str) -> str:
    symbol_upper = symbol.upper()
    if symbol_upper in {"SPAXX", "FDRXX", "FCASH", "CORE"}:
        return "money_market"
    combined = f"{description} {type_value}".lower()
    if "money market" in combined:
        return "money_market"
    if "etf" in combined:
        return "etf"
    if "mutual fund" in combined or symbol_upper.startswith("F"):
        return "mutual_fund"
    normalized_type = type_value.strip().lower().replace(" ", "_")
    # Fidelity's positions "Type" column is the account type the lot is held in
    # (Cash, Margin, Short), not the kind of security. Treating "Cash" as the
    # security type made individual stocks count as cash.
    if normalized_type and normalized_type not in {"cash", "margin", "short"}:
        return normalized_type
    return "equity"
