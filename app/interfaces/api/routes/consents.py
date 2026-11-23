"""Consent tracking: what each user agreed to, which version, and when.

Terms and privacy acceptance are recorded here. Plaid data-sharing consent is
recorded server-side by the integration routes when a connection is created or
removed, so it cannot be forged or skipped by the client.
"""

from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.application.consent_service import (
    CURRENT_VERSIONS,
    GRANTED,
    consent_history,
    outstanding_consents,
    record_consent,
)
from app.core.authentication import CurrentUser, get_current_user
from app.interfaces.api.dependencies import get_db_session

router = APIRouter(prefix="/consents", tags=["consents"])


class ConsentRecord(BaseModel):
    consent_type: str
    version: str
    action: str
    source: str
    institution_name: str | None
    recorded_at: datetime


class ConsentStatus(BaseModel):
    current_versions: dict[str, str]
    outstanding: list[str]
    history: list[ConsentRecord]


class AcceptRequest(BaseModel):
    consent_types: list[Literal["terms_of_service", "privacy_policy"]]
    versions: dict[str, str]


def _status(session: Session) -> ConsentStatus:
    return ConsentStatus(
        current_versions=CURRENT_VERSIONS,
        outstanding=outstanding_consents(session),
        history=[
            ConsentRecord(
                consent_type=row.consent_type,
                version=row.version,
                action=row.action,
                source=row.source,
                institution_name=row.institution_name,
                # SQLite drops the zone; stored times are always UTC.
                recorded_at=row.recorded_at if row.recorded_at.tzinfo else row.recorded_at.replace(tzinfo=UTC),
            )
            for row in consent_history(session)
        ],
    )


@router.get("", response_model=ConsentStatus)
def get_consents(session: Session = Depends(get_db_session, scope="function")) -> ConsentStatus:
    return _status(session)


@router.post("/accept", response_model=ConsentStatus)
def accept_consents(
    payload: AcceptRequest,
    request: Request,
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
) -> ConsentStatus:
    if not payload.consent_types:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Choose at least one document to accept.")
    for consent_type in payload.consent_types:
        # Only the version actually shown to the user may be accepted.
        if payload.versions.get(consent_type) != CURRENT_VERSIONS[consent_type]:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "These documents have been updated. Reload the page to review the latest version.",
            )
    user_agent = request.headers.get("user-agent")
    for consent_type in dict.fromkeys(payload.consent_types):
        record_consent(
            session,
            owner_id=user.owner_id,
            consent_type=consent_type,
            version=CURRENT_VERSIONS[consent_type],
            action=GRANTED,
            source="web_acceptance",
            user_agent=user_agent,
            commit=False,
        )
    session.commit()
    return _status(session)
