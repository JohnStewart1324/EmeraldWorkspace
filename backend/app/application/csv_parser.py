from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from enum import StrEnum

from app.application.chase_csv import detect_chase_csv, extract_chase_date_range, parse_chase_csv
from app.application.chase_pdf import extract_chase_pdf_date_range, parse_chase_pdf
from app.application.fidelity_csv import (
    FidelityCsvKind,
    detect_fidelity_csv_kind,
    extract_download_date,
    extract_fidelity_filename_date,
    parse_fidelity_csv,
)
from app.application.institution_csv import detect_institution_csv, parse_institution_csv
from app.application.ofx_parser import detect_ofx, extract_ofx_date_range, parse_ofx
from app.application.ports import InvestmentSyncResult


class CsvImportKind(StrEnum):
    FIDELITY_POSITIONS = "fidelity_positions"
    FIDELITY_ACTIVITY = "fidelity_activity"
    CHASE_CHECKING = "chase_checking"
    CHASE_CHECKING_PDF = "chase_checking_pdf"
    OFX_BANKING = "ofx_banking"
    INSTITUTION_CSV = "institution_csv"


@dataclass(frozen=True)
class ParsedCsvImport:
    kind: CsvImportKind
    provider: str
    result: InvestmentSyncResult
    sort_at: datetime
    imported_at: datetime


def parse_csv_import(
    file_name: str,
    content: str,
    fallback_at: datetime | None = None,
    institution_name: str | None = None,
) -> ParsedCsvImport:
    fallback = fallback_at or datetime.now(UTC)

    if institution_name:
        normalized_institution = institution_name.strip().lower()
        if normalized_institution == "fidelity":
            fidelity_kind = detect_fidelity_csv_kind(content)
            if fidelity_kind == FidelityCsvKind.UNKNOWN:
                raise ValueError(
                    "The selected Fidelity parser could not recognize this CSV layout."
                )
            parsed = parse_fidelity_csv(
                content,
                as_of=extract_download_date(content)
                or extract_fidelity_filename_date(file_name)
                or fallback,
            )
            imported_at = parsed.result.synced_at
            return ParsedCsvImport(
                kind=(
                    CsvImportKind.FIDELITY_POSITIONS
                    if fidelity_kind == FidelityCsvKind.POSITIONS
                    else CsvImportKind.FIDELITY_ACTIVITY
                ),
                provider="fidelity_csv",
                result=parsed.result,
                sort_at=imported_at,
                imported_at=imported_at,
            )
        if normalized_institution == "chase":
            parsed = parse_chase_csv(content, file_name=file_name, as_of=fallback)
            return ParsedCsvImport(
                kind=CsvImportKind.CHASE_CHECKING,
                provider="chase_import",
                result=parsed,
                sort_at=parsed.synced_at,
                imported_at=parsed.synced_at,
            )
        parsed = parse_institution_csv(
            file_name,
            content,
            as_of=fallback,
            institution_name=institution_name,
        )
        return ParsedCsvImport(
            kind=CsvImportKind.INSTITUTION_CSV,
            provider="institution_csv",
            result=parsed,
            sort_at=parsed.synced_at,
            imported_at=parsed.synced_at,
        )

    fidelity_kind = detect_fidelity_csv_kind(content)
    if fidelity_kind != FidelityCsvKind.UNKNOWN:
        parsed = parse_fidelity_csv(
            content,
            as_of=extract_download_date(content)
            or extract_fidelity_filename_date(file_name)
            or fallback,
        )
        imported_at = parsed.result.synced_at
        return ParsedCsvImport(
            kind=(
                CsvImportKind.FIDELITY_POSITIONS
                if fidelity_kind == FidelityCsvKind.POSITIONS
                else CsvImportKind.FIDELITY_ACTIVITY
            ),
            provider="fidelity_csv",
            result=parsed.result,
            sort_at=imported_at,
            imported_at=imported_at,
        )

    # Check institution-specific exports before the Chase detector. IQ Credit
    # Union uses a generic ExportedTransactions filename and a Chase-like
    # header, so routing by the filename prevents a misleading Chase account
    # number error.
    if detect_institution_csv(file_name, content):
        parsed = parse_institution_csv(file_name, content, as_of=fallback)
        return ParsedCsvImport(
            kind=CsvImportKind.INSTITUTION_CSV,
            provider="institution_csv",
            result=parsed,
            sort_at=parsed.synced_at,
            imported_at=parsed.synced_at,
        )

    if detect_chase_csv(content):
        date_range = extract_chase_date_range(content)
        parsed = parse_chase_csv(content, file_name=file_name, as_of=fallback)
        sort_at = date_range[0] if date_range is not None else parsed.synced_at
        imported_at = date_range[1] if date_range is not None else parsed.synced_at
        return ParsedCsvImport(
            kind=CsvImportKind.CHASE_CHECKING,
            provider="chase_import",
            result=parsed,
            sort_at=sort_at,
            imported_at=imported_at,
        )

    raise ValueError(
        "Unsupported CSV format. Import Fidelity, Chase, IQ Credit Union, supported institution CSV, "
        "or banking OFX/QFX files."
    )


def parse_file_import(
    file_name: str,
    content: bytes,
    fallback_at: datetime | None = None,
    institution_name: str | None = None,
) -> ParsedCsvImport:
    fallback = fallback_at or datetime.now(UTC)
    if file_name.lower().endswith((".ofx", ".qfx")):
        try:
            text = content.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = content.decode("windows-1252")
        if not detect_ofx(text):
            raise ValueError(
                "Unsupported OFX/QFX format. Export a banking statement in OFX format."
            )
        date_range = extract_ofx_date_range(text)
        parsed = parse_ofx(text, file_name=file_name, as_of=fallback)
        return ParsedCsvImport(
            kind=CsvImportKind.OFX_BANKING,
            provider="ofx_import",
            result=parsed,
            sort_at=date_range[0] if date_range is not None else parsed.synced_at,
            imported_at=date_range[1] if date_range is not None else parsed.synced_at,
        )
    if file_name.lower().endswith(".pdf"):
        date_range = extract_chase_pdf_date_range(file_name, content, fallback_at=fallback)
        parsed = parse_chase_pdf(content, file_name=file_name, as_of=fallback)
        sort_at = date_range[0] if date_range is not None else parsed.synced_at
        imported_at = date_range[1] if date_range is not None else parsed.synced_at
        return ParsedCsvImport(
            kind=CsvImportKind.CHASE_CHECKING_PDF,
            provider="chase_import",
            result=parsed,
            sort_at=sort_at,
            imported_at=imported_at,
        )

    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ValueError(f"Could not read {file_name}. Save CSV exports as UTF-8 files.") from exc
    return parse_csv_import(
        file_name,
        text,
        fallback_at=fallback,
        institution_name=institution_name,
    )
