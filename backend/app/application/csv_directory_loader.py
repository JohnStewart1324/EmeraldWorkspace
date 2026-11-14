from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from app.application.csv_parser import parse_csv_import, parse_file_import


@dataclass(frozen=True)
class CsvFilePayload:
    file_name: str
    content: bytes
    sort_at: datetime
    imported_at: datetime
    institution_name: str | None = None


def load_csv_files_from_directory(directory_path: str) -> list[CsvFilePayload]:
    root = Path(directory_path).expanduser()
    if not root.exists():
        raise ValueError(f"Directory not found: {directory_path}")
    if not root.is_dir():
        raise ValueError(f"Path is not a directory: {directory_path}")

    import_paths = sorted(
        (
            path
            for path in root.iterdir()
            if path.is_file() and path.suffix.lower() in {".csv", ".pdf", ".ofx", ".qfx"}
        ),
        key=_import_path_sort_key,
    )
    if not import_paths:
        raise ValueError(f"No CSV, PDF, OFX, or QFX files found in {root}")

    payloads: list[CsvFilePayload] = []
    for path in import_paths:
        content = path.read_bytes()
        fallback_at = datetime.fromtimestamp(path.stat().st_mtime, tz=UTC)
        parsed = parse_file_import(path.name, content, fallback_at=fallback_at)
        payloads.append(
            CsvFilePayload(
                file_name=path.name,
                content=content,
                sort_at=parsed.sort_at,
                imported_at=parsed.imported_at,
            )
        )

    return sorted(payloads, key=lambda payload: payload.sort_at)


def _import_path_sort_key(path: Path) -> datetime:
    try:
        content = path.read_bytes()
    except OSError:
        return datetime.fromtimestamp(path.stat().st_mtime, tz=UTC)
    fallback_at = datetime.fromtimestamp(path.stat().st_mtime, tz=UTC)
    try:
        if path.suffix.lower() == ".csv":
            return parse_csv_import(
                path.name,
                content.decode("utf-8-sig"),
                fallback_at=fallback_at,
            ).sort_at
        return parse_file_import(path.name, content, fallback_at=fallback_at).sort_at
    except ValueError:
        return fallback_at
