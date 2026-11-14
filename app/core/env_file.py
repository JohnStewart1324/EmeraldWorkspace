from pathlib import Path

ENV_KEYS = {
    "app_secret_key": "APP_SECRET_KEY",
    "plaid_client_id": "PLAID_CLIENT_ID",
    "plaid_secret": "PLAID_SECRET",
    "plaid_secret_arn": "PLAID_SECRET_ARN",
    "plaid_env": "PLAID_ENV",
    "plaid_products": "PLAID_PRODUCTS",
    "plaid_country_codes": "PLAID_COUNTRY_CODES",
}


def get_env_file_path() -> Path:
    return Path(__file__).resolve().parents[3] / ".env"


def update_env_file(updates: dict[str, str]) -> None:
    env_path = get_env_file_path()
    lines = env_path.read_text(encoding="utf-8").splitlines() if env_path.exists() else []
    remaining = {key.upper(): value for key, value in updates.items()}
    updated_lines: list[str] = []

    for line in lines:
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in line:
            updated_lines.append(line)
            continue

        key, _ = line.split("=", 1)
        normalized = key.strip().upper()
        if normalized in remaining:
            updated_lines.append(f"{normalized}={remaining.pop(normalized)}")
        else:
            updated_lines.append(line)

    for key, value in remaining.items():
        updated_lines.append(f"{key}={value}")

    env_path.parent.mkdir(parents=True, exist_ok=True)
    env_path.write_text("\n".join(updated_lines) + "\n", encoding="utf-8")
