from __future__ import annotations

import hashlib
import io
import re
from collections import Counter
from dataclasses import replace
from datetime import UTC, date, datetime, time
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

try:
    import pdfplumber
except ModuleNotFoundError:  # pragma: no cover - exercised only when dependencies are missing.
    pdfplumber = None

_DATE_PREFIX_RE = re.compile(
    r"^(?P<date>\d{1,2}/\d{1,2}(?:/\d{2,4})?)\s+(?P<rest>.+)$"
)
_MONEY_TOKEN_RE = re.compile(r"-?\(?\$?\d[\d,]*\.\d{2}\)?")
_MONEY_RE = re.compile(r"[^0-9.\-()]")
_ACCOUNT_RE = re.compile(
    r"(?:account\s*(?:number|#|no\.?)\D{0,20})(?P<number>[A-Za-z0-9*Xx\- ]{4,24})",
    re.IGNORECASE,
)
_BEGINNING_BALANCE_RE = re.compile(
    r"^beginning\s+balance\s+\$?\s*(?P<amount>-?\(?[\d,]+\.\d{2}\)?)",
    re.IGNORECASE,
)

_ENDING_BALANCE_RE = re.compile(
    r"(?:ending|new)\s+balance\s+\$?\s*(?P<amount>-?\(?[\d,]+\.\d{2}\)?)",
    re.IGNORECASE,
)
_MINIMUM_PAYMENT_RE = re.compile(
    r"minimum\s+payment(?:\s+due)?\s*[:$]?\s*(?P<amount>\(?\$?[\d,]+\.\d{2}\)?)",
    re.IGNORECASE,
)
_STATEMENT_PERIOD_RE = re.compile(
    r"([A-Za-z]+ \d{1,2}, \d{4})\s+through\s+([A-Za-z]+ \d{1,2}, \d{4})",
    re.IGNORECASE,
)
_TRANSACTION_DETAIL_START = "*start*transactiondetail"
_TRANSACTION_DETAIL_END = "*end*transactiondetail"
_LEGACY_CREDIT_SECTION_RES = (
    re.compile(r"^deposits and additions\b", re.IGNORECASE),
    re.compile(r"^electronic deposits\b", re.IGNORECASE),
    re.compile(r"^deposits\b", re.IGNORECASE),
    re.compile(r"^additions\b", re.IGNORECASE),
)
_LEGACY_DEBIT_SECTION_RES = (
    re.compile(r"^atm & debit card withdrawals\b", re.IGNORECASE),
    re.compile(r"^electronic withdrawals\b", re.IGNORECASE),
    re.compile(r"^checks paid\b", re.IGNORECASE),
    re.compile(r"^fees\b", re.IGNORECASE),
    re.compile(r"^withdrawals\b", re.IGNORECASE),
)
_LEGACY_NON_TRANSACTION_SECTION_RES = (
    re.compile(r"^daily ending balance\b", re.IGNORECASE),
    re.compile(r"^balance summary\b", re.IGNORECASE),
    re.compile(r"^checking summary\b", re.IGNORECASE),
    re.compile(r"^account summary\b", re.IGNORECASE),
    re.compile(r"^beginning balance\b", re.IGNORECASE),
    re.compile(r"^ending balance\b", re.IGNORECASE),
)
_DEBIT_AMOUNT_RE = re.compile(r"^\$?-[\d(]")


def detect_chase_pdf_text(text: str) -> bool:
    normalized = text.lower()
    return "chase" in normalized and ("account" in normalized or "checking" in normalized)


def extract_chase_pdf_date_range(
    file_name: str,
    content: bytes,
    fallback_at: datetime | None = None,
) -> tuple[datetime, datetime] | None:
    text = extract_pdf_text(content)
    period = _extract_statement_period(text)
    if period is not None:
        return (
            datetime.combine(period[0], time.min, tzinfo=UTC),
            datetime.combine(period[1], time.min, tzinfo=UTC),
        )

    parsed = parse_chase_pdf(content, file_name=file_name, as_of=fallback_at)
    dates = sorted(transaction.trade_date for transaction in parsed.transactions)
    if not dates:
        return None
    return (
        datetime.combine(dates[0], time.min, tzinfo=UTC),
        datetime.combine(dates[-1], time.min, tzinfo=UTC),
    )


def parse_chase_pdf(
    content: bytes,
    file_name: str,
    as_of: datetime | None = None,
) -> InvestmentSyncResult:
    text = extract_pdf_text(content)
    if not detect_chase_pdf_text(text):
        raise ValueError("Unsupported PDF format. Import Chase checking statement PDFs.")
    return parse_chase_pdf_text(text, file_name=file_name, as_of=as_of)


def extract_pdf_text(content: bytes) -> str:
    if pdfplumber is None:
        raise ValueError(
            "PDF imports require pdfplumber. Reinstall backend dependencies and try again."
        )

    with pdfplumber.open(io.BytesIO(content)) as pdf:
        pages = [page.extract_text(x_tolerance=1, y_tolerance=3) or "" for page in pdf.pages]
    text = "\n".join(page for page in pages if page.strip())
    if not text.strip():
        raise ValueError("The PDF did not contain extractable transaction text.")
    return text


def parse_chase_pdf_text(
    text: str,
    file_name: str,
    as_of: datetime | None = None,
) -> InvestmentSyncResult:
    account_identifier = _infer_account_identifier(text, file_name)
    account_name = f"Chase Checking {account_identifier[-4:]}"
    account = SyncedAccount(
        provider_account_id=account_identifier,
        name=account_name,
        mask=account_identifier[-4:] if len(account_identifier) >= 4 else account_identifier,
        account_type="checking",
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

    statement_period = _extract_statement_period(text)
    statement_year = (
        statement_period[1].year
        if statement_period is not None
        else _infer_statement_year(text, as_of)
    )
    transactions = _parse_transactions(
        text,
        account_identifier,
        statement_year,
        statement_period=statement_period,
    )
    if not transactions:
        raise ValueError("No Chase checking transactions could be parsed from the PDF.")

    # Repeated purchases can legitimately have identical dates, descriptions and amounts.
    # Keep each occurrence, while producing stable IDs when the statement is imported again.
    occurrences: Counter[str] = Counter()
    distinct_transactions: list[SyncedTransaction] = []
    for transaction in transactions:
        base_id = transaction.provider_transaction_id
        occurrences[base_id] += 1
        occurrence = occurrences[base_id]
        distinct_transactions.append(
            transaction if occurrence == 1 else replace(
                transaction, provider_transaction_id=f"{base_id}:{occurrence}"
            )
        )
    transactions = distinct_transactions

    transactions.sort(
        key=lambda transaction: (transaction.trade_date, transaction.provider_transaction_id)
    )
    latest_date = transactions[-1].trade_date
    beginning_balance = _extract_beginning_balance(text)
    ending_balance = _extract_ending_balance(text)
    minimum_payment = _extract_minimum_payment(text)
    transaction_net = sum((transaction.amount for transaction in transactions), Decimal("0"))
    _validate_statement_reconciliation(beginning_balance, ending_balance, transaction_net)

    if ending_balance is None:
        ending_balance = transaction_net

    statements: tuple[SyncedCheckingStatement, ...] = ()
    if (
        statement_period is not None
        and beginning_balance is not None
        and ending_balance is not None
    ):
        statements = (
            SyncedCheckingStatement(
                source_file_name=file_name,
                provider_account_id=account_identifier,
                period_start=statement_period[0],
                period_end=statement_period[1],
                beginning_balance=beginning_balance,
                ending_balance=ending_balance,
                transaction_count=len(transactions),
                transaction_net=transaction_net,
                minimum_payment=minimum_payment,
            ),
        )

    holding = SyncedHolding(
        provider_account_id=account_identifier,
        provider_security_id=cash_security.provider_security_id,
        quantity=ending_balance,
        cost_basis=ending_balance,
        market_value=ending_balance,
        price=Decimal("1"),
        as_of=datetime.combine(latest_date, time.min, tzinfo=UTC),
    )

    return InvestmentSyncResult(
        accounts=[account],
        securities=[cash_security],
        holdings=[holding],
        transactions=transactions,
        synced_at=as_of or holding.as_of,
        statements=statements,
    )


def _parse_transactions(
    text: str,
    account_identifier: str,
    statement_year: int,
    statement_period: tuple[date, date] | None = None,
) -> list[SyncedTransaction]:
    if _has_transaction_detail_blocks(text):
        return _parse_transaction_detail_blocks(
            text,
            account_identifier,
            statement_year,
            statement_period,
        )
    return _parse_legacy_section_transactions(
        text,
        account_identifier,
        statement_year,
        statement_period,
    )


def _has_transaction_detail_blocks(text: str) -> bool:
    return _TRANSACTION_DETAIL_START in text.lower()


def _parse_transaction_detail_blocks(
    text: str,
    account_identifier: str,
    statement_year: int,
    statement_period: tuple[date, date] | None,
) -> list[SyncedTransaction]:
    transactions: list[SyncedTransaction] = []
    skipped_lines: list[str] = []
    in_detail_block = False

    for raw_line in text.splitlines():
        line = " ".join(raw_line.split())
        if not line:
            continue

        lower = line.lower()
        if _TRANSACTION_DETAIL_START in lower:
            in_detail_block = True
            continue
        if _TRANSACTION_DETAIL_END in lower:
            in_detail_block = False
            continue
        if not in_detail_block or _is_detail_metadata_line(line):
            continue

        match = _DATE_PREFIX_RE.match(line)
        if not match:
            continue

        transaction = _build_transaction_from_line(
            match,
            account_identifier,
            statement_year,
            statement_period,
        )
        if transaction is None:
            skipped_lines.append(line)
            continue
        transactions.append(transaction)

    expected_count = _count_expected_transaction_lines(text)
    if expected_count and len(transactions) != expected_count:
        sample = skipped_lines[0][:120] if skipped_lines else "unknown"
        raise ValueError(
            "Chase PDF import incomplete: parsed "
            f"{len(transactions)} of {expected_count} transaction lines. "
            f"First skipped line: {sample}"
        )
    return transactions


def _parse_legacy_section_transactions(
    text: str,
    account_identifier: str,
    statement_year: int,
    statement_period: tuple[date, date] | None,
) -> list[SyncedTransaction]:
    transactions: list[SyncedTransaction] = []
    in_transaction_section = False

    for raw_line in text.splitlines():
        line = " ".join(raw_line.split())
        if not line:
            continue

        match = _DATE_PREFIX_RE.match(line)
        if match:
            if not in_transaction_section:
                continue
            transaction = _build_transaction_from_line(
                match,
                account_identifier,
                statement_year,
                statement_period,
            )
            if transaction is not None:
                transactions.append(transaction)
            continue

        if _matches_any_pattern(line, _LEGACY_NON_TRANSACTION_SECTION_RES):
            in_transaction_section = False
            continue
        if _matches_any_pattern(line, _LEGACY_CREDIT_SECTION_RES):
            in_transaction_section = True
            continue
        if _matches_any_pattern(line, _LEGACY_DEBIT_SECTION_RES):
            in_transaction_section = True

    return transactions


def _build_transaction_from_line(
    match: re.Match[str],
    account_identifier: str,
    statement_year: int,
    statement_period: tuple[date, date] | None,
) -> SyncedTransaction | None:
    trade_date = _parse_statement_date(
        match.group("date"),
        statement_year,
        statement_period=statement_period,
    )
    if trade_date is None:
        return None

    parsed_amount = _parse_row_amount_and_description(match.group("rest"))
    if parsed_amount is None:
        return None
    description, amount = parsed_amount

    row_type = "deposit" if amount > 0 else "purchase"
    transaction_id = hashlib.sha256(
        "|".join(
            [
                account_identifier,
                trade_date.isoformat(),
                description,
                str(abs(amount)),
            ]
        ).encode("utf-8")
    ).hexdigest()[:32]

    return SyncedTransaction(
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


def _count_expected_transaction_lines(text: str) -> int:
    count = 0
    in_detail_block = False
    for raw_line in text.splitlines():
        line = " ".join(raw_line.split())
        if not line:
            continue
        lower = line.lower()
        if _TRANSACTION_DETAIL_START in lower:
            in_detail_block = True
            continue
        if _TRANSACTION_DETAIL_END in lower:
            in_detail_block = False
            continue
        if in_detail_block and _DATE_PREFIX_RE.match(line) and not _is_detail_metadata_line(line):
            count += 1
    return count


def _is_detail_metadata_line(line: str) -> bool:
    lower = line.lower()
    return lower.startswith("beginning balance") or (
        lower.startswith("ending balance") and bool(_MONEY_TOKEN_RE.search(line))
    )


def _matches_any_pattern(line: str, patterns: tuple[re.Pattern[str], ...]) -> bool:
    return any(pattern.match(line) for pattern in patterns)


def _parse_row_amount_and_description(rest: str) -> tuple[str, Decimal] | None:
    matches = list(_MONEY_TOKEN_RE.finditer(rest))
    if not matches:
        return None

    amount_match = matches[-2] if len(matches) >= 2 else matches[-1]
    description = rest[: amount_match.start()].strip()
    if not description:
        return None
    amount_token = amount_match.group(0)
    return description, _parse_pdf_transaction_amount(amount_token, description)


def _infer_account_identifier(text: str, file_name: str) -> str:
    match = _ACCOUNT_RE.search(text)
    if match:
        normalized = re.sub(r"[^0-9A-Za-z]", "", match.group("number").replace("x", "X"))
        if normalized:
            return f"CHASE-{normalized[-8:]}"

    digest = hashlib.sha256(file_name.encode("utf-8")).hexdigest()[:8].upper()
    return f"CHASE-{digest}"


def _infer_statement_year(text: str, fallback_at: datetime | None) -> int:
    fallback_year = (fallback_at or datetime.now(UTC)).year
    statement_match = re.search(
        r"(?:statement\s+period|through|closing\s+date).{0,80}\b(20\d{2})\b",
        text,
        flags=re.IGNORECASE,
    )
    if statement_match:
        return int(statement_match.group(1))

    years = [int(year) for year in re.findall(r"\b(20\d{2})\b", text)]
    plausible_years = [year for year in years if 1990 <= year <= fallback_year + 1]
    if plausible_years:
        return max(plausible_years)
    return fallback_year


def extract_statement_period(text: str) -> tuple[date, date] | None:
    return _extract_statement_period(text)


def _extract_statement_period(text: str) -> tuple[date, date] | None:
    match = _STATEMENT_PERIOD_RE.search(text)
    if match is None:
        return None
    try:
        start = datetime.strptime(match.group(1), "%B %d, %Y").date()
        end = datetime.strptime(match.group(2), "%B %d, %Y").date()
    except ValueError:
        return None
    if start > end:
        return None
    return start, end


def _parse_statement_date(
    value: str,
    statement_year: int,
    statement_period: tuple[date, date] | None = None,
) -> date | None:
    for fmt in ("%m/%d/%Y", "%m/%d/%y"):
        try:
            return datetime.strptime(value, fmt).date()
        except ValueError:
            continue

    parts = value.split("/")
    if len(parts) != 2:
        return None
    try:
        month = int(parts[0])
        day = int(parts[1])
    except ValueError:
        return None

    if statement_period is not None:
        period_start, period_end = statement_period
        candidates: list[date] = []
        for year in sorted({period_start.year, period_end.year}):
            try:
                candidate = date(year, month, day)
            except ValueError:
                continue
            if period_start <= candidate <= period_end:
                candidates.append(candidate)
        if len(candidates) == 1:
            return candidates[0]
        if candidates:
            return candidates[-1]

    try:
        return date(statement_year, month, day)
    except ValueError:
        return None


def _normalize_amount_token(token: str) -> str:
    return token.strip().replace("\u2212", "-").replace("\u2013", "-")


def _looks_like_credit_description(description: str) -> bool:
    normalized = " ".join(description.lower().split())
    if any(
        marker in normalized
        for marker in (
            "payment to",
            "transfer to",
            "zelle payment to",
        )
    ):
        return False
    if any(
        marker in normalized
        for marker in (
            "payment from",
            "transfer from",
            "zelle payment from",
            "direct dep",
            "payroll",
            "remote online deposit",
            "mobile deposit",
            "interest paid",
            "interest payment",
            "refund",
            "reversal",
        )
    ):
        return True
    if " deposit" in normalized or normalized.endswith("deposit"):
        return True
    if "return" in normalized and "purchase" in normalized:
        return True
    return False


def _amount_token_has_debit_sign(token: str) -> bool:
    return bool(_DEBIT_AMOUNT_RE.match(_normalize_amount_token(token)))


def _money_magnitude(value: str) -> Decimal:
    normalized = _normalize_amount_token(value)
    if normalized.startswith("(") and normalized.endswith(")"):
        normalized = normalized[1:-1].strip()
    cleaned = _MONEY_RE.sub("", normalized).lstrip("-")
    if not cleaned or cleaned == "-":
        return Decimal("0")
    try:
        return abs(Decimal(cleaned))
    except InvalidOperation:
        return Decimal("0")


def _parse_pdf_transaction_amount(token: str, description: str = "") -> Decimal:
    magnitude = _money_magnitude(token)
    if _looks_like_credit_description(description):
        return magnitude
    if _amount_token_has_debit_sign(token):
        return -magnitude
    return magnitude


def _money(value: str) -> Decimal:
    normalized = value.strip()
    negative = normalized.startswith("(") and normalized.endswith(")")
    cleaned = _MONEY_RE.sub("", normalized)
    if not cleaned or cleaned == "-":
        return Decimal("0")
    try:
        amount = Decimal(cleaned)
    except InvalidOperation:
        return Decimal("0")
    return -amount if negative and amount > 0 else amount


def _extract_beginning_balance(text: str) -> Decimal | None:
    in_detail_block = False
    for raw_line in text.splitlines():
        line = " ".join(raw_line.split())
        lower = line.lower()
        if _TRANSACTION_DETAIL_START in lower:
            in_detail_block = True
            continue
        if _TRANSACTION_DETAIL_END in lower:
            in_detail_block = False
            continue
        if not in_detail_block:
            continue
        match = _BEGINNING_BALANCE_RE.match(line)
        if match:
            return _money(match.group("amount"))
    return None


def _extract_minimum_payment(text: str) -> Decimal | None:
    match = _MINIMUM_PAYMENT_RE.search(" ".join(text.split()))
    return _money(match.group("amount")) if match else None


def _validate_statement_reconciliation(
    beginning_balance: Decimal | None,
    ending_balance: Decimal | None,
    transaction_net: Decimal,
) -> None:
    if beginning_balance is None or ending_balance is None:
        return

    expected_net = ending_balance - beginning_balance
    if transaction_net != expected_net:
        raise ValueError(
            "Chase PDF balance reconciliation failed: imported transactions net "
            f"{transaction_net} but the statement balance change is {expected_net} "
            f"(beginning {beginning_balance}, ending {ending_balance})."
        )


def _extract_ending_balance(text: str) -> Decimal | None:
    matches = list(_ENDING_BALANCE_RE.finditer(text))
    if not matches:
        return None
    return _money(matches[-1].group("amount"))
