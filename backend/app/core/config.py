import os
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
    app_name: str = "Midas"
    api_host: str = "127.0.0.1"
    api_port: int = 8000
    database_url: str = f"sqlite+pysqlite:///{DEFAULT_DATABASE_PATH}"
    rds_secret_arn: str = ""
    rds_db_host: str = ""
    rds_db_port: int = 5432
    rds_db_name: str = "postgres"
    app_secret_arn: str = ""
    openai_secret_arn: str = ""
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

    openai_api_key: str = ""
    openai_model: str = "gpt-5.6-luna"

    plaid_client_id: str = ""
    plaid_secret: str = ""
    plaid_env: str = "sandbox"
    plaid_products: Annotated[list[str], NoDecode] = Field(default_factory=lambda: ["investments"])
    plaid_country_codes: Annotated[list[str], NoDecode] = Field(default_factory=lambda: ["US"])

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

    @field_validator("cors_origins", "plaid_products", "plaid_country_codes", mode="before")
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
        return bool(self.plaid_client_id and self.plaid_secret)


@lru_cache
def get_settings() -> Settings:
    return Settings()


def reload_settings() -> Settings:
    get_settings.cache_clear()
    return get_settings()
