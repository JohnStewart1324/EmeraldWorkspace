"""Record and summarize user consent decisions.

Versions must match the published legal documents (frontend LegalPage
POLICY_VERSION). When a document changes materially, bump its version here:
users are then asked to accept the new version on their next visit.
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.infrastructure.models import ConsentRecordModel

TERMS_OF_SERVICE = "terms_of_service"
PRIVACY_POLICY = "privacy_policy"
PLAID_DATA_SHARING = "plaid_data_sharing"

# Must match the version shown on the policy pages (frontend LegalPage.tsx).
# Raising it asks every signed-in user to accept again; 1.4 also has each
# account holder confirm they are 18 or older.
CURRENT_VERSIONS: dict[str, str] = {
    TERMS_OF_SERVICE: "1.4",
    PRIVACY_POLICY: "1.4",
}
# Plaid's own Link consent screen is the document; record the flow that showed it.
PLAID_CONSENT_VERSION = "plaid-link"

GRANTED = "granted"
REVOKED = "revoked"


def record_consent(
    session: Session,
    *,
    owner_id: str,
    consent_type: str,
    version: str,
    action: str,
    source: str,
    institution_name: str | None = None,
    connection_ref: str | None = None,
    user_agent: str | None = None,
    commit: bool = True,
) -> ConsentRecordModel:
    row = ConsentRecordModel(
        owner_id=owner_id,
        consent_type=consent_type,
        version=version,
        action=action,
        source=source,
        institution_name=(institution_name or None) and institution_name[:160],
        connection_ref=connection_ref,
        user_agent=(user_agent or None) and user_agent[:256],
    )
    session.add(row)
    if commit:
        session.commit()
    return row


def consent_history(session: Session) -> list[ConsentRecordModel]:
    """All records for the session's owner, newest first."""
    return list(
        session.scalars(
            select(ConsentRecordModel).order_by(ConsentRecordModel.recorded_at.desc())
        ).all()
    )


def outstanding_consents(session: Session) -> list[str]:
    """Documents whose current version the owner has not (or no longer) accepted."""
    latest: dict[str, ConsentRecordModel] = {}
    for row in consent_history(session):
        if row.consent_type in CURRENT_VERSIONS and row.consent_type not in latest:
            latest[row.consent_type] = row
    missing = []
    for consent_type, version in CURRENT_VERSIONS.items():
        row = latest.get(consent_type)
        if row is None or row.action != GRANTED or row.version != version:
            missing.append(consent_type)
    return missing
