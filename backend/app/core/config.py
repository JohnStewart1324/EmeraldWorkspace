import os
import json
from functools import lru_cache
from pathlib import Path
from typing import Annotated
from urllib.parse import quote_plus

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_DATABASE_PATH = (PROJECT_ROOT / "data" / "midas.sqlite3").as_posix()
DEFAULT_DATA_DIR = PROJECT_ROOT / "data"


class Settings(BaseSettings):
    app_env: str = "local"
    app_name: str = "Emerald"
    api_host: str = "127.0.0.1"
    api_port: int = 8000
    database_url: str = f"sqlite+pysqlite:///{DEFAULT_DATABASE_PATH}"
    rds_secret_arn: str = ""
    rds_db_host: str = ""
    rds_db_port: int = 5432
    rds_db_name: str = "postgres"
    app_secret_arn: str = ""
    openai_secret_arn: str = ""
    # Shared secret the API gateway adds to every forwarded request. When set,
    # the API refuses requests that reached the origin without the gateway.
    origin_verify_secret_arn: str = ""
    origin_verify_token: str = ""
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: ["http://localhost:5173"]
    )
    app_secret_key: str = "change-me-before-syncing-real-accounts"
    auth_mode: str = "local"
    oidc_issuer: str = ""
    oidc_audience: str = ""
    local_web_origin: str = "http://127.0.0.1:5173"

    # local = filesystem under MIDAS_DATA_DIR; s3 = private bucket (website/hosted).
    import_storage_backend: str = "local"
    s3_import_bucket: str = ""
    s3_import_prefix: str = "imports"
    aws_region: str = "us-east-2"
    # Optional SES From override. When empty, reports are sent from the signed-in email.
    report_email_from: str = ""
    # When set, reports go through Resend instead of SES (REPORT_EMAIL_FROM must
    # then be an address on the Resend-verified domain).
    resend_secret_arn: str = ""
    # Contact details Emerald AI shares when asked how to reach Emerald (match the policies).
    support_email: str = "emeraldworkspacehelp@gmail.com"
    support_phone: str = ""
    support_mailing_address: str = "851 Corporate Center Drive, Mailbox #183, Pomona, CA 91768"

    openai_api_key: str = ""
    openai_model: str = "gpt-5.6-luna"

    # Stripe Billing. Keep secret values server-side; never expose STRIPE_SECRET_KEY
    # or STRIPE_WEBHOOK_SECRET through the frontend build.
    stripe_secret_key: str = ""
    stripe_webhook_secret: str = ""
    stripe_secret_arn: str = ""
    stripe_webhook_secret_arn: str = ""
    stripe_publishable_key: str = ""
    stripe_price_plus_monthly: str = ""
    stripe_price_plus_annual: str = ""
    stripe_price_pro_monthly: str = ""
    stripe_price_pro_annual: str = ""
    stripe_billing_return_url: str = "http://127.0.0.1:5173/"
    # The public HTTPS gateway, for links in emails that call the API directly
    # (the one-click unsubscribe header).
    public_api_url: str = "https://n365mkczxj.execute-api.us-east-2.amazonaws.com"
    promotional_pro_emails: Annotated[list[str], NoDecode] = Field(default_factory=list)
    promotional_plus_emails: Annotated[list[str], NoDecode] = Field(default_factory=list)

    # First-party admin analytics.
    analytics_admin_emails: Annotated[list[str], NoDecode] = Field(default_factory=list)
    cognito_user_pool_id: str = ""

    plaid_client_id: str = ""
    plaid_secret: str = ""
    plaid_secret_arn: str = ""
    plaid_env: str = "sandbox"
    plaid_products: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: ["transactions"]
    )
    plaid_additional_consented_products: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: ["investments", "liabilities"]
    )
    # Optional Plaid Dashboard Link customization. An unknown name causes
    # INVALID_LINK_CUSTOMIZATION, so the default Link experience must omit it.
    plaid_link_customization_name: str = ""
    plaid_country_codes: Annotated[list[str], NoDecode] = Field(default_factory=lambda: ["US"])
    plaid_webhook_url: str = "https://n365mkczxj.execute-api.us-east-2.amazonaws.com/api/integrations/fidelity/webhook"

    model_config = SettingsConfigDict(env_file=("../.env", ".env"), extra="ignore")

    @property
    def resolved_data_dir(self) -> Path:
        return Path(
            os.environ.get("MIDAS_DATA_DIR")
            or os.environ.get("PORTFOLIO_TRACKER_DATA_DIR")
            or DEFAULT_DATA_DIR
        )

    @property
    def resolved_database_url(self) -> str:
        """Resolve an RDS-managed secret without placing its password in EB config."""
        if not self.rds_secret_arn:
            return self.database_url
        import json

        import boto3

        secret = boto3.client("secretsmanager", region_name=self.aws_region).get_secret_value(
            SecretId=self.rds_secret_arn
        )
        values = json.loads(secret["SecretString"])
        user = quote_plus(values["username"])
        password = quote_plus(values["password"])
        host = values.get("host") or self.rds_db_host
        if not host:
            raise RuntimeError("RDS_DB_HOST is required when the managed RDS secret has no host")
        port = values.get("port") or self.rds_db_port
        database = values.get("dbname") or self.rds_db_name
        return f"postgresql+psycopg://{user}:{password}@{host}:{port}/{database}?sslmode=require"

    @property
    def resolved_app_secret_key(self) -> str:
        """Resolve the production cipher key without storing it in EB configuration."""
        if not self.app_secret_arn:
            return self.app_secret_key
        import boto3

        secret = boto3.client("secretsmanager", region_name=self.aws_region).get_secret_value(
            SecretId=self.app_secret_arn
        )
        value = secret.get("SecretString", "").strip()
        if not value:
            raise RuntimeError("APP_SECRET_ARN does not contain a secret value")
        return value

    @property
    def resolved_openai_api_key(self) -> str:
        """Resolve the production OpenAI key from Secrets Manager."""
        if not self.openai_secret_arn:
            return self.openai_api_key
        import boto3

        value = boto3.client("secretsmanager", region_name=self.aws_region).get_secret_value(
            SecretId=self.openai_secret_arn
        ).get("SecretString", "").strip()
        if not value:
            raise RuntimeError("OPENAI_SECRET_ARN does not contain a secret value")
        return value

    def _resolved_secret(self, arn: str, fallback: str, setting_name: str) -> str:
        if not arn:
            return fallback
        import boto3

        value = boto3.client("secretsmanager", region_name=self.aws_region).get_secret_value(
            SecretId=arn
        ).get("SecretString", "").strip()
        if not value:
            raise RuntimeError(f"{setting_name} does not contain a secret value")
        return value

    @property
    def resolved_resend_api_key(self) -> str:
        """The Resend key: a plain secret, or a JSON object with one key-named field."""
        if not self.resend_secret_arn:
            return ""
        value = self._resolved_secret(self.resend_secret_arn, "", "RESEND_SECRET_ARN")
        if value.startswith("{"):
            import json

            data = json.loads(value)
            value = next((str(v).strip() for k, v in data.items() if "key" in k.lower() and v), "")
            if not value:
                raise RuntimeError("RESEND_SECRET_ARN holds no API key")
        return value

    @property
    def resolved_origin_verify_token(self) -> str:
        return self._resolved_secret(
            self.origin_verify_secret_arn,
            self.origin_verify_token,
            "ORIGIN_VERIFY_SECRET_ARN",
        )

    @property
    def resolved_stripe_secret_key(self) -> str:
        return self._resolved_secret(
            self.stripe_secret_arn,
            self.stripe_secret_key,
            "STRIPE_SECRET_ARN",
        )

    @property
    def resolved_stripe_webhook_secret(self) -> str:
        return self._resolved_secret(
            self.stripe_webhook_secret_arn,
            self.stripe_webhook_secret,
            "STRIPE_WEBHOOK_SECRET_ARN",
        )

    @property
    def resolved_plaid_credentials(self) -> tuple[str, str]:
        """Load Plaid credentials from Secrets Manager when configured."""
        if not self.plaid_secret_arn:
            return self.plaid_client_id, self.plaid_secret

        import boto3

        raw = boto3.client("secretsmanager", region_name=self.aws_region).get_secret_value(
            SecretId=self.plaid_secret_arn
        ).get("SecretString", "")
        try:
            values = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise RuntimeError("PLAID_SECRET_ARN must contain a JSON object") from exc
        if not isinstance(values, dict):
            raise RuntimeError("PLAID_SECRET_ARN must contain a JSON object")

        client_id = str(values.get("client_id") or values.get("PLAID_CLIENT_ID") or "").strip()
        secret = str(values.get("secret") or values.get("PLAID_SECRET") or "").strip()
        if not client_id or not secret:
            raise RuntimeError("PLAID_SECRET_ARN must contain client_id and secret values")
        return client_id, secret

    @property
    def resolved_plaid_client_id(self) -> str:
        return self.resolved_plaid_credentials[0]

    @property
    def resolved_plaid_secret(self) -> str:
        return self.resolved_plaid_credentials[1]

    @field_validator(
        "cors_origins",
        "plaid_products",
        "plaid_country_codes",
        "promotional_pro_emails",
        "promotional_plus_emails",
        "analytics_admin_emails",
        "plaid_additional_consented_products",
        mode="before",
    )
    @classmethod
    def split_csv(cls, value: str | list[str]) -> list[str]:
        if isinstance(value, str):
            return [item.strip() for item in value.split(",") if item.strip()]
        return value

    @property
    def plaid_base_url(self) -> str:
        if self.plaid_env == "production":
            return "https://production.plaid.com"
        if self.plaid_env == "development":
            return "https://development.plaid.com"
        return "https://sandbox.plaid.com"

    @property
    def plaid_configured(self) -> bool:
        try:
            client_id, secret = self.resolved_plaid_credentials
        except Exception:
            return False
        return bool(client_id and secret)



@lru_cache
def get_settings() -> Settings:
    return Settings()


def reload_settings() -> Settings:
    get_settings.cache_clear()
    return get_settings()
