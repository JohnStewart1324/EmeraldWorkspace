"""Welcome questions asked once after sign-up, stored per signed-in user.

The questions and their answer options are fixed here, so stored answers are
always one of a known set of short ids (never free text) and the admin page can
count them. Queries run in the caller's owner-scoped session, so a user can only
read or replace their own answers.
"""

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, field_validator
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.authentication import CurrentUser, get_current_user
from app.infrastructure.models import OnboardingResponseModel
from app.interfaces.api.dependencies import get_db_session

router = APIRouter(prefix="/onboarding", tags=["onboarding"])

# question id -> (allows several answers, option ids). Keep in step with
# frontend/src/lib/onboardingQuestions.ts.
QUESTIONS: dict[str, tuple[bool, tuple[str, ...]]] = {
    "goals": (True, ("track_investments", "net_worth", "budget", "save_goal", "pay_off_debt", "retirement", "replace_app")),
    "accounts": (True, ("brokerage", "retirement", "checking_savings", "credit_cards", "crypto", "loans")),
    "current_tool": (False, ("spreadsheet", "another_app", "bank_apps", "nothing")),
    "heard_from": (False, ("reddit", "google", "ai_assistant", "friend", "social", "other")),
}


class OnboardingRequest(BaseModel):
    status: Literal["completed", "skipped"]
    answers: dict[str, list[str]] = {}

    @field_validator("answers")
    @classmethod
    def validate_answers(cls, answers: dict[str, list[str]]) -> dict[str, list[str]]:
        cleaned: dict[str, list[str]] = {}
        for question, chosen in answers.items():
            if question not in QUESTIONS:
                raise ValueError(f"Unknown question: {question}")
            multiple, options = QUESTIONS[question]
            unique = list(dict.fromkeys(chosen))
            if any(option not in options for option in unique):
                raise ValueError(f"Unknown answer for {question}")
            if not multiple and len(unique) > 1:
                raise ValueError(f"Choose one answer for {question}")
            if unique:
                cleaned[question] = unique
        return cleaned


class OnboardingResponse(BaseModel):
    status: Literal["completed", "skipped"] | None
    answers: dict[str, list[str]]
    updated_at: datetime | None


@router.get("", response_model=OnboardingResponse)
def get_onboarding(
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
) -> OnboardingResponse:
    row = session.get(OnboardingResponseModel, user.owner_id)
    if row is None:
        return OnboardingResponse(status=None, answers={}, updated_at=None)
    return OnboardingResponse(status=row.status, answers=row.answers or {}, updated_at=row.updated_at)


@router.put("", response_model=OnboardingResponse)
def save_onboarding(
    payload: OnboardingRequest,
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
) -> OnboardingResponse:
    answers = payload.answers if payload.status == "completed" else {}
    try:
        row = session.get(OnboardingResponseModel, user.owner_id)
        if row is None:
            row = OnboardingResponseModel(owner_id=user.owner_id, answers={}, status=payload.status)
            session.add(row)
        row.status = payload.status
        row.answers = answers
        session.commit()
    except SQLAlchemyError as exc:
        session.rollback()
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, "Your answers could not be saved.") from exc
    return OnboardingResponse(status=row.status, answers=row.answers, updated_at=row.updated_at)
