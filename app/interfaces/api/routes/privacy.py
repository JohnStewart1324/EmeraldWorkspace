from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.core.authentication import CurrentUser, get_current_user
from app.infrastructure.models import PrivacyRequestModel
from app.interfaces.api.dependencies import get_db_session

router = APIRouter(prefix="/privacy", tags=["privacy"])
PRIVACY_REQUEST_RETENTION_DAYS = 365 * 5
MAX_OPEN_PRIVACY_REQUESTS = 10


class PrivacyRequestCreate(BaseModel):
    request_type: Literal["access", "correction", "export", "deletion", "appeal"]
    details: str = Field(min_length=10, max_length=4000)
    appeal_of_id: UUID | None = None


def _serialize(record: PrivacyRequestModel) -> dict[str, object]:
    return {
        "id": str(record.id),
        "request_type": record.request_type,
        "details": record.details,
        "status": record.status,
        "appeal_of_id": str(record.appeal_of_id) if record.appeal_of_id else None,
        "created_at": record.created_at.isoformat(),
        "updated_at": record.updated_at.isoformat(),
        "resolved_at": record.resolved_at.isoformat() if record.resolved_at else None,
    }


@router.post("/requests", status_code=status.HTTP_201_CREATED)
def create_privacy_request(
    request: PrivacyRequestCreate,
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
) -> dict[str, object]:
    cutoff = datetime.now(UTC) - timedelta(days=PRIVACY_REQUEST_RETENTION_DAYS)
    session.execute(
        delete(PrivacyRequestModel).where(
            PrivacyRequestModel.created_at < cutoff,
            PrivacyRequestModel.status.in_({"resolved", "denied"}),
        )
    )
    if request.request_type == "appeal" and not request.appeal_of_id:
        raise HTTPException(400, "An appeal must reference the original privacy request.")
    if request.appeal_of_id:
        original = session.scalar(
            select(PrivacyRequestModel).where(
                PrivacyRequestModel.id == request.appeal_of_id,
                PrivacyRequestModel.owner_id == user.owner_id,
            )
        )
        if not original:
            raise HTTPException(404, "The referenced privacy request was not found.")
    if len(request.details.strip()) < 10:
        raise HTTPException(422, "Describe your request in at least 10 characters.")
    open_requests = session.scalar(
        select(func.count()).select_from(PrivacyRequestModel).where(
            PrivacyRequestModel.owner_id == user.owner_id,
            PrivacyRequestModel.status.not_in({"resolved", "denied"}),
        )
    ) or 0
    if open_requests >= MAX_OPEN_PRIVACY_REQUESTS:
        raise HTTPException(
            429,
            f"You already have {open_requests} open privacy requests. We will respond to those before accepting more.",
        )
    record = PrivacyRequestModel(
        owner_id=user.owner_id,
        requester_email=user.email,
        request_type=request.request_type,
        details=request.details.strip(),
        status="received",
        appeal_of_id=request.appeal_of_id,
    )
    session.add(record)
    session.commit()
    session.refresh(record)
    return _serialize(record)


@router.get("/requests")
def list_privacy_requests(
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
) -> dict[str, list[dict[str, object]]]:
    cutoff = datetime.now(UTC) - timedelta(days=PRIVACY_REQUEST_RETENTION_DAYS)
    session.execute(
        delete(PrivacyRequestModel).where(
            PrivacyRequestModel.created_at < cutoff,
            PrivacyRequestModel.status.in_({"resolved", "denied"}),
        )
    )
    session.commit()
    records = session.scalars(
        select(PrivacyRequestModel)
        .where(PrivacyRequestModel.owner_id == user.owner_id)
        .order_by(PrivacyRequestModel.created_at.desc())
    ).all()
    return {"requests": [_serialize(record) for record in records]}
