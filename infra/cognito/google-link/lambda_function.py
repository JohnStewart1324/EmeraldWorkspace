"""Cognito pre sign-up trigger: one person, one Emerald account.

- A first Google sign-in links to the existing account with the same email.
- Email registration is refused when the address already has an account.
- A Google sign-in matching several accounts is refused with a clear reason.

Original notes on linking:

Without this, someone who registered with email and password and later chooses
"Continue with Google" gets a second, empty Emerald account. When Google
reports a verified email that matches exactly one confirmed Emerald account
whose own email is verified, the Google identity is linked to that account so
both sign-in methods open the same data.

Safety rules:
- Only external-provider sign-ups are handled; normal registration is untouched.
- Google must say the email is verified.
- The existing account must be CONFIRMED with a verified email, so nobody can
  pre-register someone else's address and capture their Google sign-in.
- Anything ambiguous (no match, several matches) falls through to a normal,
  separate sign-up rather than guessing.
"""

import logging

import boto3

# Configure only this function's logger, never the global root logger.
logger = logging.getLogger("google_link")
logger.setLevel(logging.INFO)
cognito = boto3.client("cognito-idp")


def _attribute(user: dict, name: str) -> str:
    for attribute in user.get("Attributes", []):
        if attribute.get("Name") == name:
            return attribute.get("Value", "")
    return ""


class SignUpRejected(Exception):
    """Cognito shows the message to the app as "PreSignUp failed with error <message>"."""


# Stable codes the website maps to friendly text; the rest is for anyone reading logs.
EMAIL_IN_USE = "EMAIL_IN_USE: An account with this email already exists."
GOOGLE_ACCOUNT_EXISTS = "GOOGLE_ACCOUNT_EXISTS: This email already signs in with Google."
DUPLICATE_ACCOUNTS = "DUPLICATE_ACCOUNTS: This email belongs to more than one Emerald account."


def _users_with_email(pool_id: str, email: str) -> list[dict]:
    users = cognito.list_users(UserPoolId=pool_id, Filter=f'email = "{email}"', Limit=10).get("Users", [])
    return [user for user in users if _attribute(user, "email").strip().lower() == email]


def _clean_email(attributes: dict) -> str:
    email = (attributes.get("email") or "").strip().lower()
    # Never let an address alter the ListUsers filter expression.
    return "" if '"' in email or "\\" in email else email


def lambda_handler(event, _context):
    trigger = event.get("triggerSource")
    attributes = event.get("request", {}).get("userAttributes", {})
    email = _clean_email(attributes)
    pool_id = event.get("userPoolId", "")

    # Email/password registration: one person, one account. Refuse a second
    # account for an address that already has a confirmed one (password or
    # Google), which is how duplicate accounts used to appear.
    if trigger == "PreSignUp_SignUp":
        if not email:
            return event
        existing = [user for user in _users_with_email(pool_id, email) if user.get("UserStatus") in {"CONFIRMED", "EXTERNAL_PROVIDER"}]
        if any(user.get("UserStatus") == "CONFIRMED" for user in existing):
            logger.info("signup_rejected_email_in_use")
            raise SignUpRejected(EMAIL_IN_USE)
        if existing:
            logger.info("signup_rejected_google_account")
            raise SignUpRejected(GOOGLE_ACCOUNT_EXISTS)
        return event

    if trigger != "PreSignUp_ExternalProvider":
        return event

    verified = str(attributes.get("email_verified", "")).lower() == "true"
    provider_name, _, provider_user_id = (event.get("userName") or "").partition("_")
    if not email or not verified or not provider_user_id:
        return event

    candidates = [
        user
        for user in _users_with_email(pool_id, email)
        if user.get("UserStatus") == "CONFIRMED" and _attribute(user, "email_verified").lower() == "true"
    ]
    if not candidates:
        return event  # A new person: Cognito creates their account.
    if len(candidates) > 1:
        # Never guess which account someone meant; stop with a clear reason
        # instead of quietly creating a separate, empty account.
        logger.info("external_signin_rejected_duplicate_accounts")
        raise SignUpRejected(DUPLICATE_ACCOUNTS)

    cognito.admin_link_provider_for_user(
        UserPoolId=pool_id,
        DestinationUser={"ProviderName": "Cognito", "ProviderAttributeValue": candidates[0]["Username"]},
        SourceUser={
            "ProviderName": provider_name,
            "ProviderAttributeName": "Cognito_Subject",
            "ProviderAttributeValue": provider_user_id,
        },
    )
    # No email or account identifiers in logs.
    logger.info("linked_external_identity", extra={"provider": provider_name})
    return event
