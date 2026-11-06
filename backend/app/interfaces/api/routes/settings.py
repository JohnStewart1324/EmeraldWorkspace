from fastapi import APIRouter, Depends

from app.core.authentication import require_local_user
from app.core.config import Settings, get_settings, reload_settings
from app.core.env_file import ENV_KEYS, update_env_file
from app.interfaces.schemas import IntegrationSettingsResponse, IntegrationSettingsUpdateRequest

router = APIRouter(
    prefix="/settings", tags=["settings"], dependencies=[Depends(require_local_user)]
)


def _is_secret_set(value: str, default: str) -> bool:
    return bool(value and value != default)


@router.get("/integrations", response_model=IntegrationSettingsResponse)
def get_integration_settings(
    settings: Settings = Depends(get_settings),
) -> IntegrationSettingsResponse:
    return IntegrationSettingsResponse(
        app_secret_key_set=_is_secret_set(
            settings.app_secret_key, "change-me-before-syncing-real-accounts"
        ),
        plaid_client_id=settings.resolved_plaid_client_id if settings.plaid_configured else "",
        plaid_secret_set=settings.plaid_configured,
        plaid_env=settings.plaid_env,
        plaid_products=settings.plaid_products,
        plaid_country_codes=settings.plaid_country_codes,
        plaid_configured=settings.plaid_configured,
    )


@router.put("/integrations", response_model=IntegrationSettingsResponse)
def update_integration_settings(
    request: IntegrationSettingsUpdateRequest,
    settings: Settings = Depends(get_settings),
) -> IntegrationSettingsResponse:
    updates: dict[str, str] = {}

    if request.app_secret_key is not None and request.app_secret_key.strip():
        updates[ENV_KEYS["app_secret_key"]] = request.app_secret_key.strip()
    if request.plaid_client_id is not None:
        updates[ENV_KEYS["plaid_client_id"]] = request.plaid_client_id.strip()
    if request.plaid_secret is not None and request.plaid_secret.strip():
        updates[ENV_KEYS["plaid_secret"]] = request.plaid_secret.strip()
    if request.plaid_env is not None:
        updates[ENV_KEYS["plaid_env"]] = request.plaid_env.strip()
    if request.plaid_products is not None:
        updates[ENV_KEYS["plaid_products"]] = ",".join(request.plaid_products)
    if request.plaid_country_codes is not None:
        updates[ENV_KEYS["plaid_country_codes"]] = ",".join(request.plaid_country_codes)

    if updates:
        update_env_file(updates)

    refreshed = reload_settings()
    return IntegrationSettingsResponse(
        app_secret_key_set=_is_secret_set(
            refreshed.app_secret_key, "change-me-before-syncing-real-accounts"
        ),
        plaid_client_id=refreshed.resolved_plaid_client_id if refreshed.plaid_configured else "",
        plaid_secret_set=refreshed.plaid_configured,
        plaid_env=refreshed.plaid_env,
        plaid_products=refreshed.plaid_products,
        plaid_country_codes=refreshed.plaid_country_codes,
        plaid_configured=refreshed.plaid_configured,
    )
