import json
from pathlib import Path

SETTINGS_FILE = Path(__file__).resolve().parents[3] / "data" / "local_settings.json"


def get_csv_import_directory() -> str | None:
    if not SETTINGS_FILE.exists():
        return None
    data = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
    directory = data.get("csv_import_directory")
    return directory if directory else None


def set_csv_import_directory(directory_path: str | None) -> None:
    SETTINGS_FILE.parent.mkdir(parents=True, exist_ok=True)
    data = {}
    if SETTINGS_FILE.exists():
        data = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
    data["csv_import_directory"] = directory_path
    SETTINGS_FILE.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
