"""Make emailed one-time codes Emerald's second sign-in factor (no authenticator app).

Since 2026-12-11 Cognito asks for a 6-digit code, emailed to the account's
verified address, when someone signs in with a password on a device it doesn't
remember. After the code is entered the browser becomes a remembered device
(Cognito device tracking), so later sign-ins there skip the code. Passkeys
(Face ID / Touch ID) still count as multi-factor on their own. Authenticator
apps (TOTP) are turned off.

Codes are delivered only through Resend: the pool's custom email sender Lambda
(infra/cognito/email-sender, trigger ``CustomEmailSender_Authentication``)
receives every code Cognito would send. Cognito still insists on an Amazon SES
"developer" email configuration before it allows email MFA, so this script
points that setting at the verified SES domain. SES never sends the codes while
the custom sender is attached, so the SES sandbox does not matter. Resend's free
plan allows 100 emails a day (3,000 a month), shared with sign-up and reset
codes and report emails; upgrade Resend if the sender Lambda starts failing.

Steps, in order (each is safe to rerun):
  python scripts/configure_email_mfa.py                 # show the current state
  python scripts/configure_email_mfa.py --enable-email  # allow email codes (authenticator still on)
  # deploy the frontend that handles email codes, then:
  python scripts/configure_email_mfa.py --finish        # authenticator off, remember devices, move users
  python scripts/configure_email_mfa.py --revert        # authenticator back on, email codes and devices off

Cognito's update calls reset omitted fields, so every pool setting is copied
and compared afterwards. Needs exported AWS credentials (see the boto3 note in
the project docs for Git Bash).
"""

from __future__ import annotations

import copy
import sys

import boto3
from botocore.exceptions import ClientError

REGION = "us-east-2"
POOL_ID = "us-east-2_yJRkTITZB"
DOMAIN = "emeraldworkspace.com"
FROM = f"Emerald Workspace <no-reply@{DOMAIN}>"
REPLY_TO = "emeraldworkspacehelp@gmail.com"
# Cognito's own template, used only if the custom email sender is ever detached.
EMAIL_MFA = {"Subject": "Your Emerald Workspace sign-in code", "Message": "Your Emerald Workspace sign-in code is {####}"}
# Codes only on devices Cognito doesn't remember; every confirmed device is remembered.
DEVICES = {"ChallengeRequiredOnNewDevice": True, "DeviceOnlyRememberedOnUserPrompt": False}
POOL_FIELDS = [
    "Policies", "DeletionProtection", "LambdaConfig", "AutoVerifiedAttributes", "SmsVerificationMessage",
    "EmailVerificationMessage", "EmailVerificationSubject", "VerificationMessageTemplate", "SmsAuthenticationMessage",
    "UserAttributeUpdateSettings", "MfaConfiguration", "DeviceConfiguration", "EmailConfiguration", "SmsConfiguration",
    "UserPoolTags", "AdminCreateUserConfig", "UserPoolAddOns", "AccountRecoverySetting", "PoolName", "UserPoolTier",
]

session = boto3.session.Session(region_name=REGION)
cognito = session.client("cognito-idp")
sts = session.client("sts")


def pool() -> dict:
    return cognito.describe_user_pool(UserPoolId=POOL_ID)["UserPool"]


def mfa_config() -> dict:
    config = cognito.get_user_pool_mfa_config(UserPoolId=POOL_ID)
    config.pop("ResponseMetadata", None)
    return config


def update_pool(changes: dict) -> None:
    """Change only the named pool fields; stop if anything else moved."""
    before = pool()
    mfa_before = mfa_config()
    update = copy.deepcopy({key: before[key] for key in POOL_FIELDS if key in before})
    update.update(changes)
    if update.get("DeviceConfiguration") is None:
        update.pop("DeviceConfiguration", None)
    update.get("AdminCreateUserConfig", {}).pop("UnusedAccountValidityDays", None)
    cognito.update_user_pool(UserPoolId=POOL_ID, **update)
    after = pool()
    changed = [k for k in POOL_FIELDS if k not in changes and before.get(k) != after.get(k)]
    if changed or mfa_config() != mfa_before:
        sys.exit(f"Unexpected user pool changes: {changed or 'MFA/passkey configuration'}. Review in the Cognito console.")
    for key in changes:
        print(f"{key} now:", after.get(key))


def set_mfa(totp: bool, email: bool) -> None:
    current = mfa_config()
    request = {
        "UserPoolId": POOL_ID,
        "MfaConfiguration": current["MfaConfiguration"],
        "SoftwareTokenMfaConfiguration": {"Enabled": totp},
        "WebAuthnConfiguration": current["WebAuthnConfiguration"],
    }
    if "SmsMfaConfiguration" in current:
        request["SmsMfaConfiguration"] = current["SmsMfaConfiguration"]
    if email:
        request["EmailMfaConfiguration"] = EMAIL_MFA
    cognito.set_user_pool_mfa_config(**request)
    after = mfa_config()
    if after["MfaConfiguration"] != current["MfaConfiguration"] or after["WebAuthnConfiguration"] != current["WebAuthnConfiguration"]:
        sys.exit("MFA requirement or passkey settings changed unexpectedly. Review in the Cognito console.")
    print("MFA now:", after)


def ensure_developer_email() -> None:
    """Email MFA needs an SES 'developer' email configuration; the custom sender still delivers."""
    email = pool().get("EmailConfiguration", {})
    if email.get("EmailSendingAccount") == "DEVELOPER":
        return
    if not pool().get("LambdaConfig", {}).get("CustomEmailSender"):
        sys.exit("The Resend custom email sender isn't attached; SES (sandbox) would send codes. Attach it first.")
    account = sts.get_caller_identity()["Account"]
    update_pool({"EmailConfiguration": {
        "EmailSendingAccount": "DEVELOPER",
        "SourceArn": f"arn:aws:ses:{REGION}:{account}:identity/{DOMAIN}",
        "From": FROM,
        "ReplyToEmailAddress": REPLY_TO,
    }})


def users():
    for page in cognito.get_paginator("list_users").paginate(UserPoolId=POOL_ID):
        yield from page["Users"]


def mfa_users() -> list[tuple[str, list[str], str | None]]:
    rows = []
    for user in users():
        detail = cognito.admin_get_user(UserPoolId=POOL_ID, Username=user["Username"])
        rows.append((user["Username"], detail.get("UserMFASettingList", []), detail.get("PreferredMfaSetting")))
    return rows


def move_users_to_email() -> None:
    """Turn the authenticator off for every user; email-verified users prefer email codes."""
    moved = 0
    for user in users():
        attributes = {a["Name"]: a["Value"] for a in user.get("Attributes", [])}
        detail = cognito.admin_get_user(UserPoolId=POOL_ID, Username=user["Username"])
        if "SOFTWARE_TOKEN_MFA" not in detail.get("UserMFASettingList", []) and detail.get("PreferredMfaSetting") != "SOFTWARE_TOKEN_MFA":
            continue
        settings = {"UserPoolId": POOL_ID, "Username": user["Username"], "SoftwareTokenMfaSettings": {"Enabled": False, "PreferredMfa": False}}
        if attributes.get("email_verified") == "true":
            settings["EmailMfaSettings"] = {"Enabled": True, "PreferredMfa": True}
        cognito.admin_set_user_mfa_preference(**settings)
        moved += 1
    print(f"Moved {moved} user(s) from the authenticator app to email codes.")


def show() -> None:
    current = pool()
    print("Tier:", current.get("UserPoolTier"))
    print("Email configuration:", current.get("EmailConfiguration"))
    print("Custom email sender:", bool(current.get("LambdaConfig", {}).get("CustomEmailSender")))
    print("Device configuration:", current.get("DeviceConfiguration"))
    print("MFA:", mfa_config())
    rows = mfa_users()
    totp = sum("SOFTWARE_TOKEN_MFA" in methods for _, methods, _ in rows)
    email = sum("EMAIL_OTP" in methods for _, methods, _ in rows)
    print(f"Users: {len(rows)}; with authenticator app: {totp}; with email codes set: {email}")


def main() -> None:
    try:
        if "--enable-email" in sys.argv:
            ensure_developer_email()
            set_mfa(totp=True, email=True)
        elif "--finish" in sys.argv:
            ensure_developer_email()
            set_mfa(totp=False, email=True)
            update_pool({"DeviceConfiguration": DEVICES})
            move_users_to_email()
        elif "--revert" in sys.argv:
            set_mfa(totp=True, email=False)
            update_pool({"DeviceConfiguration": None})
            print("Users must set up an authenticator app at their next sign-in.")
        show()
    except ClientError as error:
        sys.exit(f"{error.response['Error']['Code']}: {error.response['Error']['Message']}")


if __name__ == "__main__":
    main()
