from functools import lru_cache
from typing import Annotated

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    app_env: str = "local"
    app_name: str = "Portfolio Tracker"
    api_host: str = "127.0.0.1"
    api_port: int = 8000
    database_url: str = "postgresql+psycopg://portfolio:portfolio@localhost:5432/portfolio_tracker"
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: ["http://localhost:5173"]
    )
    app_secret_key: str = "change-me-before-syncing-real-accounts"

    plaid_client_id: str = ""
    plaid_secret: str = ""
    plaid_env: str = "sandbox"
    plaid_products: Annotated[list[str], NoDecode] = Field(default_factory=lambda: ["investments"])
    plaid_country_codes: Annotated[list[str], NoDecode] = Field(default_factory=lambda: ["US"])

    model_config = SettingsConfigDict(env_file=("../.env", ".env"), extra="ignore")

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
