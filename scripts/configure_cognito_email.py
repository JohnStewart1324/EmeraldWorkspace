"""Send Cognito's sign-up, verification and password-reset emails through Amazon SES.

Cognito's built-in sender allows only about 50 emails a day for the whole user
pool. This switches the pool to SES, sending as
``Emerald Workspace <no-reply@emeraldworkspace.com>`` with replies going to the
support address.

It refuses to switch while SES is still in the sandbox: a sandboxed account can
only email verified addresses, so new users would receive no codes at all.

Every other user pool setting is copied unchanged (Cognito's update call resets
omitted fields) and compared afterwards, including MFA and passkey settings.

Since 2026-12-11 email MFA (scripts/configure_email_mfa.py) needs the DEVELOPER
setting, so ``--revert`` fails while email codes are on; revert email MFA first.

Usage (needs exported AWS credentials):
  python scripts/configure_cognito_email.py           # check readiness, show the plan
  python scripts/configure_cognito_email.py --apply   # switch Cognito to SES
  python scripts/configure_cognito_email.py --revert  # back to Cognito's built-in sender
"""

from __future__ import annotations

import copy
import sys

import boto3

REGION = "us-east-2"
POOL_ID = "us-east-2_yJRkTITZB"
DOMAIN = "emeraldworkspace.com"
FROM = f"Emerald Workspace <no-reply@{DOMAIN}>"
REPLY_TO = "emeraldworkspacehelp@gmail.com"
POOL_FIELDS = [
    "Policies", "DeletionProtection", "LambdaConfig", "AutoVerifiedAttributes", "SmsVerificationMessage",
    "EmailVerificationMessage", "EmailVerificationSubject", "VerificationMessageTemplate", "SmsAuthenticationMessage",
    "UserAttributeUpdateSettings", "MfaConfiguration", "DeviceConfiguration", "EmailConfiguration", "SmsConfiguration",
    "UserPoolTags", "AdminCreateUserConfig", "UserPoolAddOns", "AccountRecoverySetting", "PoolName", "UserPoolTier",
]

session = boto3.session.Session(region_name=REGION)
cognito = session.client("cognito-idp")
ses = session.client("sesv2")
sts = session.client("sts")


def readiness() -> list[str]:
    problems = []
    identity = ses.get_email_identity(EmailIdentity=DOMAIN)
    if not identity.get("VerifiedForSendingStatus"):
        problems.append(f"SES has not verified {DOMAIN} yet (DKIM status: {identity['DkimAttributes']['Status']}).")
    if not ses.get_account()["ProductionAccessEnabled"]:
        problems.append("SES is still in the sandbox; request production access first (new users would get no codes).")
    return problems


def update_email(configuration: dict) -> None:
    pool = cognito.describe_user_pool(UserPoolId=POOL_ID)["UserPool"]
    mfa_before = cognito.get_user_pool_mfa_config(UserPoolId=POOL_ID)
    # Deep copy: `pool` must stay unchanged as the "before" for the comparison.
    update = copy.deepcopy({key: pool[key] for key in POOL_FIELDS if key in pool})
    update["EmailConfiguration"] = configuration
    update.get("AdminCreateUserConfig", {}).pop("UnusedAccountValidityDays", None)
    cognito.update_user_pool(UserPoolId=POOL_ID, **update)
    after = cognito.describe_user_pool(UserPoolId=POOL_ID)["UserPool"]
    mfa_after = cognito.get_user_pool_mfa_config(UserPoolId=POOL_ID)
    mfa_before.pop("ResponseMetadata", None)
    mfa_after.pop("ResponseMetadata", None)
    changed = [k for k in POOL_FIELDS if k != "EmailConfiguration" and pool.get(k) != after.get(k)]
    if changed or mfa_before != mfa_after:
        sys.exit(f"Unexpected user pool changes: {changed or 'MFA/passkey configuration'}. Review in the Cognito console.")
    print("Email configuration now:", after.get("EmailConfiguration"))


def main() -> None:
    if "--revert" in sys.argv:
        print("Reverting to Cognito's built-in email sender (about 50 emails a day).")
        update_email({"EmailSendingAccount": "COGNITO_DEFAULT"})
        return
    account = sts.get_caller_identity()["Account"]
    target = {
        "EmailSendingAccount": "DEVELOPER",
        "SourceArn": f"arn:aws:ses:{REGION}:{account}:identity/{DOMAIN}",
        "From": FROM,
        "ReplyToEmailAddress": REPLY_TO,
    }
    current = cognito.describe_user_pool(UserPoolId=POOL_ID)["UserPool"].get("EmailConfiguration")
    print("Current:", current)
    print("Target: ", target)
    problems = readiness()
    for problem in problems:
        print("Not ready:", problem)
    if "--apply" not in sys.argv:
        print("Plan only; rerun with --apply once ready." if not problems else "Fix the items above, then rerun.")
        return
    if problems:
        sys.exit("Refusing to switch while not ready.")
    update_email(target)


if __name__ == "__main__":
    main()
