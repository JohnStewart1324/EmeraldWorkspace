import hashlib
import json
import os
from pathlib import Path

from app.core.authentication import CurrentUser

DATA_DIRECTORY = Path(
    os.environ.get(
        "MIDAS_DATA_DIR",
        os.environ.get(
            "PORTFOLIO_TRACKER_DATA_DIR",
            Path(__file__).resolve().parents[3] / "data",
        ),
    )
)
SETTINGS_FILE = DATA_DIRECTORY / "local_settings.json"
DEFAULT_IMPORT_DIRECTORY = Path(
    os.environ.get(
        "MIDAS_IMPORT_DIR",
        os.environ.get(
            "PORTFOLIO_TRACKER_IMPORT_DIR",
            Path.home() / "Documents" / "Midas" / "Imports",
        ),
    )
)


def get_user_import_directory(user: CurrentUser) -> Path:
    if user.local:
        return Path(get_csv_import_directory() or DEFAULT_IMPORT_DIRECTORY).expanduser()
    # Never interpolate a token subject or an uploaded filename into a user root.
    user_key = hashlib.sha256(user.owner_id.encode()).hexdigest()
    directory = DATA_DIRECTORY / "users" / user_key / "imports"
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def get_csv_import_directory() -> str | None:
    if not SETTINGS_FILE.exists():
        DEFAULT_IMPORT_DIRECTORY.mkdir(parents=True, exist_ok=True)
        return str(DEFAULT_IMPORT_DIRECTORY)
    data = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
    directory = data.get("csv_import_directory")
    if directory:
        return directory
    DEFAULT_IMPORT_DIRECTORY.mkdir(parents=True, exist_ok=True)
    return str(DEFAULT_IMPORT_DIRECTORY)


def set_csv_import_directory(directory_path: str | None) -> None:
    SETTINGS_FILE.parent.mkdir(parents=True, exist_ok=True)
    data = {}
    if SETTINGS_FILE.exists():
        data = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
    data["csv_import_directory"] = directory_path
    if directory_path:
        Path(directory_path).expanduser().mkdir(parents=True, exist_ok=True)
    SETTINGS_FILE.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
