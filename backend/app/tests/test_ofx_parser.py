from decimal import Decimal

import pytest

from app.application.csv_parser import CsvImportKind, parse_file_import
from app.application.ofx_parser import detect_ofx, parse_ofx

OFX = """OFXHEADER:100
DATA:OFXSGML

<OFX>
<BANKMSGSRSV1><STMTTRNRS><STMTRS>
<CURDEF>USD
<BANKACCTFROM><BANKID>021000021<ACCTID>123456789<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20260101000000<DTEND>20260131235959
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260103<TRNAMT>2500.00<FITID>pay-1<NAME>Payroll</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260105<TRNAMT>-25.50<FITID>food-1<NAME>Cafe</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL><BALAMT>3474.50<DTASOF>20260131235959</LEDGERBAL>
</STMTRS></STMTTRNRS></BANKMSGSRSV1>
</OFX>
"""


def test_parse_banking_ofx() -> None:
    assert detect_ofx(OFX)

    result = parse_ofx(OFX, "checking.ofx")

    assert result.accounts[0].provider_account_id == "123456789"
    assert result.accounts[0].account_type == "checking"
    assert result.holdings[0].market_value == Decimal("3474.50")
    assert len(result.transactions) == 2
    assert result.statements[0].period_end.isoformat() == "2026-01-31"


def test_file_parser_classifies_qfx() -> None:
    parsed = parse_file_import("checking.qfx", OFX.encode())

    assert parsed.kind == CsvImportKind.OFX_BANKING
    assert parsed.provider == "ofx_import"


def test_parse_banking_ofx_rejects_non_usd() -> None:
    with pytest.raises(ValueError, match="Only USD"):
        parse_ofx(OFX.replace("<CURDEF>USD", "<CURDEF>EUR"), "euro.ofx")
