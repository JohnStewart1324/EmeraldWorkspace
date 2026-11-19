from dataclasses import dataclass
from datetime import UTC, datetime

from app.application.chase_pdf import extract_pdf_text, extract_statement_period
from app.application.csv_directory_loader import CsvFilePayload, load_csv_files_from_directory
from app.application.csv_parser import CsvImportKind, parse_file_import
from app.infrastructure.repositories import SQLAlchemyCsvImportRepository


@dataclass(frozen=True)
class CsvImportSummary:
    file_name: str
    kind: CsvImportKind
    accounts: int
    securities: int
    holdings: int
    transactions: int
    imported_at: datetime


@dataclass(frozen=True)
class CsvBatchImportSummary:
    files_processed: int
    accounts: int
    securities: int
    holdings: int
    transactions: int
    files: list[CsvImportSummary]
    # Set when some files were skipped because the plan's limit was reached.
    warning: str | None = None


class CsvImportService:
    def __init__(self, repository: SQLAlchemyCsvImportRepository) -> None:
        self._repository = repository

    def import_files(self, files: list[tuple[str, bytes | str]]) -> CsvBatchImportSummary:
        now = datetime.now(UTC)
        payloads = [
            CsvFilePayload(
                file_name=file_name,
                content=content.encode("utf-8") if isinstance(content, str) else content,
                sort_at=now,
                imported_at=now,
            )
            for file_name, content in files
        ]
        return self._import_payloads(payloads)

    def import_directory(self, directory_path: str) -> CsvBatchImportSummary:
        payloads = load_csv_files_from_directory(directory_path)
        return self._import_payloads(payloads)

    def import_payloads(self, payloads: list[CsvFilePayload]) -> CsvBatchImportSummary:
        return self._import_payloads(payloads)

    def clear_imported_data(self) -> dict[str, int]:
        return self._repository.clear_imported_data()

    def _import_payloads(self, payloads: list[CsvFilePayload]) -> CsvBatchImportSummary:
        if not payloads:
            raise ValueError("Select at least one CSV, PDF, OFX, or QFX file to import.")

        parsed_payloads = [
            (
                payload,
                parse_file_import(
                    payload.file_name,
                    payload.content,
                    fallback_at=payload.imported_at,
                    institution_name=payload.institution_name,
                ),
            )
            for payload in payloads
        ]
        ordered_payloads = sorted(parsed_payloads, key=lambda item: item[1].sort_at)
        summaries: list[CsvImportSummary] = []
        last_position_account_ids: dict[str, set[str]] = {}
        total_accounts = 0
        total_securities = 0
        total_holdings = 0
        total_transactions = 0

        for payload, parsed in ordered_payloads:
            if parsed.kind == CsvImportKind.FIDELITY_POSITIONS:
                last_position_account_ids[parsed.provider] = {
                    account.provider_account_id for account in parsed.result.accounts
                }

            totals = self._repository.import_investment_data(parsed.provider, parsed.result)
            if parsed.result.transactions:
                if parsed.kind == CsvImportKind.CHASE_CHECKING_PDF:
                    period = extract_statement_period(extract_pdf_text(payload.content))
                    if period is not None:
                        date_start, date_end = period
                    else:
                        trade_dates = [
                            transaction.trade_date for transaction in parsed.result.transactions
                        ]
                        date_start = min(trade_dates)
                        date_end = max(trade_dates)
                else:
                    trade_dates = [
                        transaction.trade_date for transaction in parsed.result.transactions
                    ]
                    date_start = min(trade_dates)
                    date_end = max(trade_dates)
                for account in parsed.result.accounts:
                    keep_ids = {
                        transaction.provider_transaction_id
                        for transaction in parsed.result.transactions
                        if transaction.provider_account_id == account.provider_account_id
                    }
                    if keep_ids:
                        self._repository.remove_stale_transactions(
                            parsed.provider,
                            account.provider_account_id,
                            keep_ids,
                            trade_date_start=date_start,
                            trade_date_end=date_end,
                        )
            total_accounts = max(total_accounts, totals["accounts"])
            total_securities = max(total_securities, totals["securities"])
            total_holdings += totals["holdings"]
            total_transactions += totals["transactions"]
            summaries.append(
                CsvImportSummary(
                    file_name=payload.file_name,
                    kind=parsed.kind,
                    accounts=totals["accounts"],
                    securities=totals["securities"],
                    holdings=totals["holdings"],
                    transactions=totals["transactions"],
                    imported_at=parsed.imported_at,
                )
            )

        for provider, account_ids in last_position_account_ids.items():
            if account_ids:
                self._repository.remove_stale_accounts(provider, account_ids)

        self._repository.commit()

        return CsvBatchImportSummary(
            files_processed=len(summaries),
            accounts=total_accounts,
            securities=total_securities,
            holdings=total_holdings,
            transactions=total_transactions,
            files=summaries,
        )
