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


def test_individual_stocks_in_a_cash_account_are_equities_not_cash() -> None:
    from app.domain.portfolio.entities import Security, is_cash_equivalent
    from uuid import uuid4

    content = (
        "Account Number,Account Name,Symbol,Description,Quantity,Last Price,Current Value,Cost Basis,Type\n"
        "Z39207067,Brokerage,SPAXX**,HELD IN MONEY MARKET,,,\"$2,622.52\",,Cash\n"
        "Z39207067,Brokerage,AAPL,APPLE INC,8.000,$356.27,\"$2,850.16\",\"$2,139.68\",Cash\n"
        "Z39207067,Brokerage,MSFT,MICROSOFT CORP,5.000,$523.88,\"$2,619.40\",\"$2,537.45\",Margin\n"
    )
    parsed = parse_fidelity_positions_csv(content)
    types = {security.symbol.rstrip("*"): security.security_type for security in parsed.securities}

    # "Cash"/"Margin" in Fidelity's Type column is the account type, not the security.
    assert types["AAPL"] == "equity"
    assert types["MSFT"] == "equity"
    assert types["SPAXX"] == "money_market"
    aapl = Security(id=uuid4(), symbol="AAPL", name="APPLE INC", security_type=types["AAPL"], currency="USD")
    assert not is_cash_equivalent(aapl)


def test_activity_placeholder_symbols_fit_the_symbol_column() -> None:
    from app.application.fidelity_csv import parse_fidelity_activity_csv

    content = (
        "Run Date,Account,Action,Symbol,Description,Type,Quantity,Price,Commission,Fees,Accrued Interest,Amount,Settlement Date\n"
        "11/18/2025,Z39207067,Electronic Funds Transfer Received,,Electronic Funds Transfer Received,Cash,,,$0.00,$0.00,$0.00,\"$22,000.00\",11/19/2025\n"
    )
    result = parse_fidelity_activity_csv(content)

    # securities.symbol is VARCHAR(32): longer placeholder symbols fail on Postgres.
    assert all(len(security.symbol) <= 32 for security in result.securities)
    assert result.securities[0].provider_security_id == "ELECTRONIC_FUNDS_TRANSFER_RECEIVED"
