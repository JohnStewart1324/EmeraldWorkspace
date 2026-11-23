"""FIRE planner assumptions, stored per signed-in user so they follow them across devices.

One row per user, shared by every account. Queries run in the caller's
owner-scoped session, so a user can only read or replace their own row.
"""

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.authentication import CurrentUser, get_current_user
from app.infrastructure.models import FireAssumptionsModel
from app.interfaces.api.dependencies import get_db_session

router = APIRouter(prefix="/fire", tags=["fire"])


class FireAssumptions(BaseModel):
    # Field names and limits match the FIRE panel's inputs.
    model_config = ConfigDict(populate_by_name=True)

    age: float = Field(ge=0, le=100)
    assets: float = Field(ge=0, le=1_000_000_000)
    savings: float = Field(ge=0, le=10_000_000)
    spending: float = Field(ge=0, le=100_000_000)
    income: float = Field(ge=0, le=100_000_000)
    return_rate: float = Field(alias="returnRate", ge=-10, le=30)
    inflation: float = Field(ge=0, le=20)
    withdrawal: float = Field(ge=0.1, le=10)
    horizon: float = Field(ge=1, le=100)


class FireAssumptionsResponse(BaseModel):
    assumptions: FireAssumptions | None
    updated_at: datetime | None


@router.get("", response_model=FireAssumptionsResponse, response_model_by_alias=True)
def get_fire_assumptions(
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
) -> FireAssumptionsResponse:
    row = session.get(FireAssumptionsModel, user.owner_id)
    if row is None:
        return FireAssumptionsResponse(assumptions=None, updated_at=None)
    return FireAssumptionsResponse(assumptions=FireAssumptions.model_validate(row.assumptions), updated_at=row.updated_at)


@router.put("", response_model=FireAssumptionsResponse, response_model_by_alias=True)
def save_fire_assumptions(
    payload: FireAssumptions,
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
) -> FireAssumptionsResponse:
    try:
        row = session.get(FireAssumptionsModel, user.owner_id)
        if row is None:
            row = FireAssumptionsModel(owner_id=user.owner_id, assumptions={})
            session.add(row)
        row.assumptions = payload.model_dump(by_alias=True)
        session.commit()
    except SQLAlchemyError as exc:
        session.rollback()
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, "Your FIRE assumptions could not be saved.") from exc
    return FireAssumptionsResponse(assumptions=payload, updated_at=row.updated_at)
