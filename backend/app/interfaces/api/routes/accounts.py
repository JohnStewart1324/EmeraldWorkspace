from fastapi import APIRouter, Depends
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.infrastructure.database import is_database_reachable
from app.infrastructure.repositories import SQLAlchemyAccountRepository
from app.interfaces.api.dependencies import get_db_session
from app.interfaces.schemas import AccountResponse

router = APIRouter(prefix="/accounts", tags=["accounts"])


@router.get("", response_model=list[AccountResponse])
def list_accounts(session: Session = Depends(get_db_session)) -> list[AccountResponse]:
    if not is_database_reachable():
        return []

    try:
        accounts = SQLAlchemyAccountRepository(session).list_accounts()
    except SQLAlchemyError:
        return []
    return [AccountResponse.from_domain(account) for account in accounts]
