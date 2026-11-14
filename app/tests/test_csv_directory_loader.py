# ruff: noqa: E501
from pathlib import Path

from app.application.csv_directory_loader import load_csv_files_from_directory


def test_load_csv_files_from_directory_sorts_oldest_first(tmp_path: Path) -> None:
    older = tmp_path / "2026-01-01-positions.csv"
    newer = tmp_path / "2026-02-01-positions.csv"
    csv_body = """Account Number,Account Name,Symbol,Description,Quantity,Last Price,Last Price Change,Current Value,Today's Gain/Loss Dollar,Today's Gain/Loss Percent,Total Gain/Loss Dollar,Total Gain/Loss Percent,Percent Of Account,Cost Basis,Cost Basis Per Share,Type
Z9999999,INDIVIDUAL,VTI,Vanguard Total Stock Market ETF,10,$250.00,+$1.00,$2500.00,+$10.00,+0.40%,+$100.00,+4.00%,100.00%,$2400.00,$240.00,ETF
"""
    older.write_text(csv_body + '\n"Date downloaded 01/01/2026 9:00 PM ET"\n', encoding="utf-8")
    newer.write_text(csv_body + '\n"Date downloaded 02/01/2026 9:00 PM ET"\n', encoding="utf-8")

    payloads = load_csv_files_from_directory(str(tmp_path))

    assert [payload.file_name for payload in payloads] == [
        "2026-01-01-positions.csv",
        "2026-02-01-positions.csv",
    ]
    assert payloads[0].sort_at < payloads[1].sort_at
