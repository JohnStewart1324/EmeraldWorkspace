"""Verified identity for hosted requests; explicit single-user mode for local use."""

import hashlib
from dataclasses import dataclass
from functools import lru_cache
from urllib.parse import urlparse

import jwt
from fastapi import Depends, HTTPException, Request
from jwt import PyJWKClient

from app.core.config import Settings, get_settings

LOCAL_OWNER_ID = "local-desktop-user"


@dataclass(frozen=True)
class CurrentUser:
    owner_id: str
    local: bool = False
    email: str | None = None


def validate_auth_configuration(settings: Settings) -> None:
    if settings.auth_mode == "local":
        if settings.app_env not in {"local", "test"}:
            raise RuntimeError("Hosted deployments require AUTH_MODE=oidc.")
        if settings.api_host not in {"127.0.0.1", "localhost", "::1"}:
            raise RuntimeError("Local authentication requires a loopback API_HOST.")
    elif settings.auth_mode == "oidc":
        issuer = urlparse(settings.oidc_issuer)
        if issuer.scheme != "https" or not issuer.netloc or not settings.oidc_audience:
            raise RuntimeError("OIDC_ISSUER (HTTPS) and OIDC_AUDIENCE must be configured.")
    else:
        raise RuntimeError("AUTH_MODE must be local or oidc.")


@lru_cache(maxsize=4)
def _jwks_client(issuer: str) -> PyJWKClient:
    return PyJWKClient(f"{issuer.rstrip('/')}/.well-known/jwks.json", timeout=5)


def verify_identity_token(token: str, settings: Settings) -> CurrentUser:
    # Never use an issuer, key URL, algorithm, or user ID supplied by the request.
    signing_key = _jwks_client(settings.oidc_issuer).get_signing_key_from_jwt(token)
    claims = jwt.decode(
        token,
        signing_key.key,
        algorithms=["RS256"],
        audience=settings.oidc_audience,
        issuer=settings.oidc_issuer,
        options={"require": ["exp", "iat", "iss", "sub", "aud", "token_use"]},
    )
    # Cognito ID tokens have aud; access tokens have client_id and are not accepted here.
    if claims.get("token_use", "id") != "id":
        raise jwt.InvalidTokenError("An ID token is required.")
    subject = claims["sub"]
    if not isinstance(subject, str) or not subject.strip():
        raise jwt.InvalidTokenError("Missing subject.")
    # Email grants privileges (admin access, complimentary plans). Users can
    # change their own email attribute, and Cognito issues the new value
    # before it is verified, so only a verified email is trusted.
    email_claim = claims.get("email")
    email_verified = claims.get("email_verified") in (True, "true")
    email = (
        email_claim.strip()
        if email_verified and isinstance(email_claim, str) and "@" in email_claim
        else None
    )
    identity = hashlib.sha256(f"{settings.oidc_issuer}\0{subject}".encode()).hexdigest()
    return CurrentUser(owner_id=f"oidc:{identity}", email=email)


def get_current_user(request: Request, settings: Settings = Depends(get_settings)) -> CurrentUser:
    try:
        validate_auth_configuration(settings)
    except RuntimeError as exc:
        raise HTTPException(503, "Authentication is not configured for this deployment.") from exc
    if settings.auth_mode == "local":
        if not request.client or request.client.host not in {"127.0.0.1", "::1", "testclient"}:
            raise HTTPException(403, "Local access is restricted to this computer.")
        origin = request.headers.get("origin")
        allowed = {settings.local_web_origin, "http://localhost:5173", "null"}
        if origin and origin not in allowed:
            raise HTTPException(403, "This origin is not allowed for local access.")
        return CurrentUser(LOCAL_OWNER_ID, local=True)
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(
            401, "Sign in to access your portfolio.", headers={"WWW-Authenticate": "Bearer"}
        )
    try:
        user = verify_identity_token(token, settings)
    except (jwt.PyJWTError, ValueError) as exc:
        raise HTTPException(
            401,
            "Your session is invalid or expired. Sign in again.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
    # Lets middleware see who made the request (for example, the plan-limit email).
    request.state.current_user = user
    return user


def require_local_user(user: CurrentUser = Depends(get_current_user)) -> CurrentUser:
    if not user.local:
        raise HTTPException(403, "This setting is managed by the server administrator.")
    return user


def is_configured_admin(user: CurrentUser, settings: Settings) -> bool:
    """True when the signed-in email is in ANALYTICS_ADMIN_EMAILS (hosted users only)."""
    allowed_emails = {email.strip().casefold() for email in settings.analytics_admin_emails if email.strip()}
    return bool(user.email) and user.email.casefold() in allowed_emails


def require_admin_user(
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> CurrentUser:
    """Require the configured admin email for hosted admin-only endpoints."""
    if user.local:
        return user
    if not is_configured_admin(user, settings):
        raise HTTPException(403, "Administrator access is required.")
    return user
