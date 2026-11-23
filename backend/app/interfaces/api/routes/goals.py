"""Savings goals, stored per signed-in user so they follow them across devices.

Every query runs in the caller's owner-scoped session, and goals are keyed by
(owner, goal id): one user's goal ids can never read or overwrite another's.
"""

from datetime import date
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Response, status
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.authentication import CurrentUser, get_current_user
from app.infrastructure.models import SavingsGoalModel
from app.core.config import Settings, get_settings
from app.interfaces.api.dependencies import get_db_session
from app.core.plan_limits import limits_for
from app.interfaces.api.routes.billing import current_plan

router = APIRouter(prefix="/goals", tags=["goals"])

MAX_GOALS_PER_USER = 100
MAX_ENTRIES_PER_GOAL = 5000
_ID_PATTERN = r"^[A-Za-z0-9_-]{1,80}$"
_MAX_AMOUNT = Decimal("100000000000")


class GoalContribution(BaseModel):
    id: str = Field(pattern=_ID_PATTERN)
    date: date
    amount: Decimal = Field(ge=-_MAX_AMOUNT, le=_MAX_AMOUNT, decimal_places=2)
    note: str | None = Field(default=None, max_length=120)
    kind: Literal["starting"] | None = None

    @field_validator("amount")
    @classmethod
    def non_zero(cls, value: Decimal) -> Decimal:
        if value == 0:
            raise ValueError("A contribution cannot be zero.")
        return value


class SavingsGoal(BaseModel):
    id: str = Field(pattern=_ID_PATTERN)
    name: str = Field(min_length=1, max_length=80)
    target: Decimal = Field(gt=0, le=_MAX_AMOUNT, decimal_places=2)
    target_month: str | None = Field(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$")
    monthly_plan: Decimal | None = Field(default=None, gt=0, le=_MAX_AMOUNT, decimal_places=2)
    contributions: list[GoalContribution] = Field(default_factory=list, max_length=MAX_ENTRIES_PER_GOAL)
    created_at: date

    @field_validator("name")
    @classmethod
    def trimmed_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("A goal needs a name.")
        return value

    @model_validator(mode="after")
    def one_plan(self) -> "SavingsGoal":
        if self.target_month and self.monthly_plan:
            raise ValueError("Choose either a target month or a monthly amount, not both.")
        return self

    @classmethod
    def from_model(cls, row: SavingsGoalModel) -> "SavingsGoal":
        return cls(
            id=row.goal_id,
            name=row.name,
            target=row.target,
            target_month=row.target_month,
            monthly_plan=row.monthly_plan,
            contributions=row.contributions or [],
            created_at=row.created_on,
        )


@router.get("", response_model=list[SavingsGoal])
def list_goals(session: Session = Depends(get_db_session, scope="function")) -> list[SavingsGoal]:
    rows = session.scalars(
        select(SavingsGoalModel).order_by(SavingsGoalModel.created_at, SavingsGoalModel.goal_id)
    ).all()
    return [SavingsGoal.from_model(row) for row in rows]


@router.put("/{goal_id}", response_model=SavingsGoal)
def save_goal(
    payload: SavingsGoal,
    goal_id: str = Path(pattern=_ID_PATTERN),
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> SavingsGoal:
    if payload.id != goal_id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The goal id does not match the URL.")
    contributions = [entry.model_dump(mode="json", exclude_none=True) for entry in payload.contributions]
    try:
        row = session.get(SavingsGoalModel, (user.owner_id, goal_id))
        if row is None:
            existing = session.scalar(select(func.count()).select_from(SavingsGoalModel)) or 0
            if existing >= MAX_GOALS_PER_USER:
                raise HTTPException(status.HTTP_409_CONFLICT, f"You can have up to {MAX_GOALS_PER_USER} goals.")
            # Basic includes one goal; existing goals are kept and can still be edited.
            plan_goals = limits_for(current_plan(session, user, settings)).savings_goals
            if plan_goals is not None and existing >= plan_goals:
                raise HTTPException(
                    status.HTTP_402_PAYMENT_REQUIRED,
                    "Basic includes one goal. Upgrade to Plus or Pro for unlimited goals.",
                    headers={"X-Emerald-Premium": "required"},
                )
            row = SavingsGoalModel(owner_id=user.owner_id, goal_id=goal_id, created_on=payload.created_at)
            session.add(row)
        row.name = payload.name
        row.target = payload.target
        row.target_month = payload.target_month
        row.monthly_plan = payload.monthly_plan
        row.contributions = contributions
        session.commit()
    except SQLAlchemyError as exc:
        session.rollback()
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, "The goal could not be saved.") from exc
    return SavingsGoal.from_model(row)


@router.delete("/{goal_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_goal(
    goal_id: str = Path(pattern=_ID_PATTERN),
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
) -> Response:
    row = session.get(SavingsGoalModel, (user.owner_id, goal_id))
    if row is not None:
        session.delete(row)
        session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
