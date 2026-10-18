from decimal import Decimal
from pathlib import Path

import pytest

from app.application.chase_pdf import (
    _count_expected_transaction_lines,
    extract_pdf_text,
    parse_chase_pdf,
    parse_chase_pdf_text,
)

CHASE_STATEMENT_TEXT = """
JPMorgan Chase Bank, N.A.
Account Number: 0000001234
Statement Period 01/01/2026 through 01/31/2026

Deposits and Additions
01/03 Payroll Deposit 2500.00

ATM & Debit Card Withdrawals
01/05 Trader Joe's -54.21
01/06 Shell Oil -41.18
01/07 Coffee Shop -6.75

Electronic Withdrawals
05/11 Zelle Payment To Gwyn Jpm99Cgbmlpz -42.30 23,005.19
05/12 Zelle Payment From Nicholas Lopez 26.00 23,031.19

Daily Ending Balance
05/11 23,005.19

Ending Balance $2,397.86
"""


def test_parse_chase_pdf_text_creates_checking_account_and_categories() -> None:
    result = parse_chase_pdf_text(CHASE_STATEMENT_TEXT, file_name="statement.pdf")

    assert len(result.accounts) == 1
    assert result.accounts[0].provider_account_id.endswith("1234")
    assert result.accounts[0].account_type == "checking"
    assert len(result.transactions) == 6
    assert result.transactions[0].trade_date.isoformat() == "2026-01-03"
    assert result.transactions[1].amount == Decimal("-54.21")
    assert result.transactions[1].category == "groceries"
    assert result.transactions[2].category == "gas"
    assert result.transactions[3].category == "eating_out"
    assert result.transactions[4].trade_date.isoformat() == "2026-05-11"
    assert result.transactions[4].amount == Decimal("-42.30")
    assert result.transactions[5].trade_date.isoformat() == "2026-05-12"
    assert result.transactions[5].amount == Decimal("26.00")
    assert result.transactions[5].category == "zelle"
    assert result.holdings[0].market_value == Decimal("2397.86")


def test_parse_chase_pdf_text_treats_extracted_minus_on_credits_as_positive() -> None:
    text = """
JPMorgan Chase Bank, N.A.
Account Number: 0000001234
Statement Period 01/01/2026 through 01/31/2026

Electronic Withdrawals
05/12 Zelle Payment From Nicholas Lopez -26.00 23,031.19
05/13 Remote Online Deposit -1,542.17 24,573.36

Ending Balance $24,573.36
"""
    result = parse_chase_pdf_text(text, file_name="statement.pdf")

    assert len(result.transactions) == 2
    assert result.transactions[0].amount == Decimal("26.00")
    assert result.transactions[0].transaction_type == "deposit"
    assert result.transactions[1].amount == Decimal("1542.17")
    assert result.transactions[1].transaction_type == "deposit"


def test_parse_chase_pdf_text_treats_unsigned_amounts_as_credits() -> None:
    text = """
JPMorgan Chase Bank, N.A.
Account Number: 0000001234
Statement Period 01/01/2026 through 01/31/2026

Electronic Withdrawals
05/12 Zelle Payment From Nicholas Lopez 26.00 23,031.19
05/13 Card Purchase Return Airbnb 1542.17 24,573.36
05/14 Trader Joe's 54.21 24,519.15

Ending Balance $24,519.15
"""
    result = parse_chase_pdf_text(text, file_name="statement.pdf")

    assert len(result.transactions) == 3
    assert result.transactions[0].amount == Decimal("26.00")
    assert result.transactions[0].transaction_type == "deposit"
    assert result.transactions[1].amount == Decimal("1542.17")
    assert result.transactions[1].transaction_type == "deposit"
    assert result.transactions[2].amount == Decimal("54.21")
    assert result.transactions[2].transaction_type == "deposit"


CHASE_TRANSACTION_DETAIL_TEXT = """
JPMorgan Chase Bank, N.A.
Account Number: 000000891287580
April 21, 2026 through May 20, 2026

*start*summary
Deposits and Additions 11,558.47
ATM & Debit Card Withdrawals -2,928.53
Electronic Withdrawals -22,140.46
Ending Balance $5,478.52
*end*summary
*start*transactiondetail
TRANSACTION DETAIL
DATE DESCRIPTION AMOUNT BALANCE
Beginning Balance $10,000.00
05/01 Card Purchase 04/30 Costco Whse #1015 San Dimas CA Card 3733 -82.08 9,917.92
05/01 Zelle Payment To Matthew Alvo Jpm99Cf7E0Wg -25.00 9,892.92
05/04 Zelle Payment From Matthew Alvo Wfct124Ml6Pb 120.00 10,012.92
05/08 Card Purchase 05/07 Costco Whse #1015 San Dimas CA Card 3733 -9.07 10,003.85
05/11 Scholarship Amer Payments 88Edcdd17Bf35F6 CCD ID: 9513103002 3,333.33 13,337.18
05/11 Zelle Payment To Gwyn Jpm99Cgbmlpz -42.30 13,294.88
05/14 Card Purchase Return 05/12 The Home Depot #6617 Glendora CA Card 22.13 13,317.01
05/20 Card Purchase With Pin 05/20 Petaluma 88 Inc Petaluma CA Card 3733 -72.68 13,244.33
Ending Balance $13,244.33
*end*transactiondetail
"""


def test_parse_chase_transaction_detail_includes_early_month_dates() -> None:
    result = parse_chase_pdf_text(
        CHASE_TRANSACTION_DETAIL_TEXT,
        file_name="statement.pdf",
    )

    assert len(result.transactions) == 8
    assert len(result.statements) == 1
    assert result.statements[0].beginning_balance == Decimal("10000.00")
    assert result.statements[0].ending_balance == Decimal("13244.33")
    assert result.statements[0].transaction_net == Decimal("3244.33")
    assert result.transactions[0].trade_date.isoformat() == "2026-05-01"
    assert result.transactions[0].amount == Decimal("-82.08")
    assert result.transactions[2].trade_date.isoformat() == "2026-05-04"
    assert result.transactions[2].amount == Decimal("120.00")
    assert result.transactions[3].trade_date.isoformat() == "2026-05-08"
    assert any(
        transaction.description.startswith("Scholarship Amer Payments")
        for transaction in result.transactions
    )


def test_parse_chase_transaction_detail_assigns_prior_year_for_december_dates() -> None:
    text = """
JPMorgan Chase Bank, N.A.
Account Number: 000000891287580
December 19, 2025 through January 22, 2026

*start*transactiondetail
TRANSACTION DETAIL
12/19 Card Purchase 12/19 College Transcript Clover.Com VA Card 3733 -10.40 15,831.39
01/02 Card Purchase 01/01 Tebex.Org New York NY Card 3733 -30.00 16,945.33
01/22 Online Transfer From Chk ...0575 Transaction#: 27793121691 2,553.87 11,522.33
Ending Balance $11,522.33
*end*transactiondetail
"""
    result = parse_chase_pdf_text(text, file_name="statement.pdf")

    assert len(result.transactions) == 3
    assert result.transactions[0].trade_date.isoformat() == "2025-12-19"
    assert result.transactions[1].trade_date.isoformat() == "2026-01-02"
    assert result.transactions[2].trade_date.isoformat() == "2026-01-22"


@pytest.mark.parametrize(
    "file_name,expected_count",
    [
        ("20260122-statements-7580-.pdf", 56),
        ("20260220-statements-7580-.pdf", 51),
        ("20260319-statements-7580-.pdf", 43),
        ("20260420-statements-7580-.pdf", 81),
        ("20260520-statements-7580-.pdf", 60),
        ("20260618-statements-7580-.pdf", 73),
    ],
)
def test_parse_real_chase_pdfs_import_every_transaction_line(
    file_name: str,
    expected_count: int,
) -> None:
    pdf_path = Path(r"C:\FidelityCSV") / file_name
    if not pdf_path.exists():
        pytest.skip("Local Chase PDF fixtures are unavailable.")

    content = pdf_path.read_bytes()
    text = extract_pdf_text(content)
    assert _count_expected_transaction_lines(text) == expected_count

    result = parse_chase_pdf(content, file_name=file_name)
    assert len(result.transactions) == expected_count
