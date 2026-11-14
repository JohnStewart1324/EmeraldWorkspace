from __future__ import annotations

import hashlib
import re
from datetime import UTC, date, datetime
from decimal import Decimal, InvalidOperation

from app.application.ports import (
    InvestmentSyncResult,
    SyncedAccount,
    SyncedCheckingStatement,
    SyncedHolding,
    SyncedSecurity,
    SyncedTransaction,
)
from app.application.transaction_categories import categorize_checking_transaction


def detect_ofx(content: str) -> bool:
    upper = content.upper()
    return "<OFX>" in upper and ("<BANKMSGSRSV1>" in upper or "<CREDITCARDMSGSRSV1>" in upper)


def parse_ofx(content: str, file_name: str, as_of: datetime | None = None) -> InvestmentSyncResult:
    if not detect_ofx(content):
        raise ValueError("The file is not a supported banking OFX/QFX document.")

    account_id = _value(content, "ACCTID")
    if not account_id:
        account_id = hashlib.sha256(file_name.encode("utf-8")).hexdigest()[:16]
    account_type_value = (_value(content, "ACCTTYPE") or "checking").lower()
    is_credit = "<CREDITCARDMSGSRSV1>" in content.upper()
    account_type = "credit" if is_credit else account_type_value
    currency = (_value(content, "CURDEF") or "USD").upper()
    if currency != "USD":
        raise ValueError("Only USD accounts are currently supported for OFX/QFX imports.")
    institution = _institution_name(content)
    display_name = f"{account_type.title()} ••••{account_id[-4:]}"

    transaction_blocks = re.findall(
        r"<STMTTRN>(.*?)(?:</STMTTRN>|(?=<STMTTRN>)|(?=</BANKTRANLIST>))",
        content,
        flags=re.IGNORECASE | re.DOTALL,
    )
    transactions: list[SyncedTransaction] = []
    for index, block in enumerate(transaction_blocks):
        posted = _date_value(_value(block, "DTPOSTED"))
        amount = _decimal(_value(block, "TRNAMT"))
        if posted is None or amount is None:
            continue
        transaction_type = (_value(block, "TRNTYPE") or "other").lower()
        description = _value(block, "NAME") or _value(block, "MEMO") or transaction_type.title()
        fitid = (
            _value(block, "FITID")
            or hashlib.sha256(
                f"{account_id}|{posted.isoformat()}|{amount}|{description}|{index}".encode()
            ).hexdigest()[:32]
        )
        transactions.append(
            SyncedTransaction(
                provider_transaction_id=f"{account_id}:{fitid}",
                provider_account_id=account_id,
                provider_security_id=None,
                transaction_type=transaction_type,
                category=categorize_checking_transaction(description, transaction_type, amount),
                trade_date=posted,
                settle_date=None,
                quantity=None,
                price=None,
                amount=amount,
                fees=Decimal("0"),
                description=description,
            )
        )
    if not transactions:
        raise ValueError("No banking transactions could be parsed from the OFX/QFX file.")

    transactions.sort(key=lambda item: (item.trade_date, item.provider_transaction_id))
    end_date = _date_value(_value(content, "DTEND")) or transactions[-1].trade_date
    start_date = _date_value(_value(content, "DTSTART")) or transactions[0].trade_date
    ending_balance = _decimal(_value(content, "BALAMT"))
    transaction_net = sum((item.amount for item in transactions), Decimal("0"))
    if ending_balance is None:
        ending_balance = transaction_net
    beginning_balance = ending_balance - transaction_net
    synced_at = as_of or datetime.combine(end_date, datetime.min.time(), tzinfo=UTC)

    account = SyncedAccount(
        provider_account_id=account_id,
        name=display_name,
        mask=account_id[-4:],
        account_type=account_type,
        institution_name=institution,
        currency=currency,
    )
    cash_id = f"{account_id}:cash"
    security = SyncedSecurity(
        provider_security_id=cash_id,
        symbol="CASH",
        name=f"{display_name} Balance",
        security_type="cash",
        currency=currency,
    )
    holding = SyncedHolding(
        provider_account_id=account_id,
        provider_security_id=cash_id,
        quantity=ending_balance,
        cost_basis=ending_balance,
        market_value=ending_balance,
        price=Decimal("1"),
        as_of=synced_at,
    )
    statement = SyncedCheckingStatement(
        source_file_name=file_name,
        provider_account_id=account_id,
        period_start=start_date,
        period_end=end_date,
        beginning_balance=beginning_balance,
        ending_balance=ending_balance,
        transaction_count=len(transactions),
        transaction_net=transaction_net,
    )
    return InvestmentSyncResult(
        accounts=[account],
        securities=[security],
        holdings=[holding],
        transactions=transactions,
        synced_at=synced_at,
        statements=(statement,),
    )


def extract_ofx_date_range(content: str) -> tuple[datetime, datetime] | None:
    start = _date_value(_value(content, "DTSTART"))
    end = _date_value(_value(content, "DTEND"))
    if start is None or end is None:
        return None
    return (
        datetime.combine(start, datetime.min.time(), tzinfo=UTC),
        datetime.combine(end, datetime.min.time(), tzinfo=UTC),
    )


def _value(content: str, tag: str) -> str | None:
    match = re.search(rf"<{tag}(?:\s[^>]*)?>\s*([^<\r\n]+)", content, flags=re.IGNORECASE)
    return match.group(1).strip() if match else None


def _institution_name(content: str) -> str:
    value = _value(content, "ORG") or _value(content, "FI")
    if value:
        return value.strip()
    bank_id = _value(content, "BANKID")
    return f"Bank {bank_id}" if bank_id else "OFX Import"


def _date_value(value: str | None) -> date | None:
    if not value:
        return None
    digits = re.sub(r"\D", "", value)[:8]
    if len(digits) != 8:
        return None
    try:
        return datetime.strptime(digits, "%Y%m%d").date()
    except ValueError:
        return None


def _decimal(value: str | None) -> Decimal | None:
    if value is None:
        return None
    try:
        return Decimal(value.strip())
    except (InvalidOperation, ValueError):
        return None
