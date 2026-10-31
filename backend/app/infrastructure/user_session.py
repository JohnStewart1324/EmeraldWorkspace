"""Session-enforced ownership for every financial model and ORM bulk operation."""

from sqlalchemy import event, inspect, select
from sqlalchemy.orm import Session, with_loader_criteria

from app.core.authentication import LOCAL_OWNER_ID
from app.infrastructure.models import (
    AccountModel,
    IntegrationConnectionModel,
    SecurityModel,
    UserOwned,
)


class UserSession(Session):
    def __init__(self, *args, owner_id: str = LOCAL_OWNER_ID, **kwargs):
        if not owner_id:
            raise ValueError("An authenticated owner is required.")
        super().__init__(*args, **kwargs)
        self.info["owner_id"] = owner_id


@event.listens_for(UserSession, "do_orm_execute")
def restrict_queries(execute_state) -> None:
    if not execute_state.is_orm_statement:
        raise ValueError("Raw SQL is not allowed in user-scoped sessions.")
    owner_id = execute_state.session.info["owner_id"]
    if execute_state.is_select or execute_state.is_update or execute_state.is_delete:
        execute_state.statement = execute_state.statement.options(
            with_loader_criteria(
                UserOwned, lambda model: model.owner_id == owner_id, include_aliases=True
            )
        )
    if execute_state.is_insert:
        raise ValueError("Use ORM objects for user-scoped inserts.")
    if execute_state.is_update:
        values = getattr(execute_state.statement, "_values", {})
        protected = {"owner_id", "account_id", "security_id", "connection_id"}
        if any(getattr(key, "key", key) in protected for key in values):
            raise ValueError("Record ownership and relations cannot be changed in bulk.")


@event.listens_for(UserSession, "before_flush")
def restrict_writes(session: UserSession, _flush_context, _instances) -> None:
    owner_id = session.info["owner_id"]
    for row in list(session.new) + list(session.dirty) + list(session.deleted):
        if not isinstance(row, UserOwned):
            raise ValueError("Unowned model in user-scoped session.")
        state = inspect(row)
        if row in session.new:
            if row.owner_id not in (None, owner_id):
                raise ValueError("Cannot create another user's record.")
            row.owner_id = owner_id
        elif row.owner_id != owner_id or state.attrs.owner_id.history.has_changes():
            raise ValueError("Cannot change another user's record or its ownership.")
        if row in session.deleted:
            continue
        for attribute, model in (
            ("connection_id", IntegrationConnectionModel),
            ("account_id", AccountModel),
            ("security_id", SecurityModel),
        ):
            reference = getattr(row, attribute, None)
            if reference is None:
                continue
            pending = any(
                isinstance(parent, model) and parent.id == reference and parent.owner_id == owner_id
                for parent in session.new
            )
            if (
                not pending
                and session.scalar(select(model.id).where(model.id == reference)) is None
            ):
                raise ValueError("Referenced record does not belong to this user.")
