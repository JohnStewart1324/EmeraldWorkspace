from decimal import Decimal
from pathlib import Path

from app.application.fidelity_csv import (
    FidelityCsvKind,
    detect_fidelity_csv_kind,
    extract_fidelity_filename_date,
    parse_fidelity_positions_csv,
)


def test_extract_fidelity_filename_date() -> None:
    assert extract_fidelity_filename_date("Portfolio_Positions_Oct-22-2026.csv").date().isoformat() == "2026-10-22"
    assert extract_fidelity_filename_date("fidelity_positions_20261018.csv").date().isoformat() == "2026-10-18"

EXAMPLE_POSITIONS = Path(__file__).resolve().parents[1] / "fixtures" / "fidelity_positions_example.csv"


def test_detect_fidelity_positions_csv() -> None:
    content = EXAMPLE_POSITIONS.read_text(encoding="utf-8")
    assert detect_fidelity_csv_kind(content) == FidelityCsvKind.POSITIONS


def test_parse_fidelity_positions_csv() -> None:
    content = EXAMPLE_POSITIONS.read_text(encoding="utf-8")
    result = parse_fidelity_positions_csv(content)

    assert len(result.accounts) == 3
    assert len(result.holdings) == 7
    assert result.holdings[0].market_value > 0
    assert any(holding.provider_security_id == "ABC" for holding in result.holdings)

    roth_wtf = next(
        holding
        for holding in result.holdings
        if holding.provider_security_id == "WTF"
    )
    assert roth_wtf.daily_gain_loss == Decimal("81.14")
    assert roth_wtf.daily_gain_loss_percent == Decimal("4.24")


def test_parse_fidelity_activity_csv() -> None:
    content = """Run Date,Account,Action,Symbol,Description,Type,Quantity,Price,Commission,Fees,Accrued Interest,Amount,Settlement Date
03/15/2026,Z1234567,You bought,VTI,VANGUARD TOTAL STOCK MARKET ETF,Margin,10,$250.00,$0.00,$0.00,$0.00,-$2500.00,03/18/2026
"""
    from app.application.fidelity_csv import parse_fidelity_activity_csv

    result = parse_fidelity_activity_csv(content)
    assert len(result.transactions) == 1
    assert result.transactions[0].transaction_type == "you_bought"
    assert result.transactions[0].amount == Decimal("-2500.00")
