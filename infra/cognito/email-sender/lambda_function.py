"""Cognito custom email sender: delivers Emerald's account emails through Resend.

Cognito hands this function every account email it would otherwise send itself
(sign-up and resend codes, password resets, email verification, invitations).
The one-time code arrives encrypted with the pool's KMS key; it is decrypted
here, placed in a branded email and sent with the Resend API. Codes and email
addresses are never logged.

Configured by scripts/configure_cognito_email_sender.py. Environment:
  KEY_ARN         KMS key Cognito encrypts codes with
  SECRET_ID       Secrets Manager secret holding the Resend API key
  FROM_ADDRESS    e.g. "Emerald Workspace <no-reply@emeraldworkspace.com>"
  REPLY_TO        support address replies should reach
"""

from __future__ import annotations

import base64
import html
import json
import logging
import os
import urllib.error
import urllib.request

import boto3

logger = logging.getLogger("emerald.email_sender")
logger.setLevel(logging.INFO)

RESEND_URL = "https://api.resend.com/emails"
SITE_URL = "https://www.emeraldworkspace.com"
BRAND = "#13734e"

secrets = boto3.client("secretsmanager")
_api_key: str | None = None
_decrypt = None  # set lazily so tests can run without the encryption SDK


# Subject, heading, intro line and closing note for each trigger. Triggers not
# listed (such as account-takeover notices, which need a higher Cognito tier)
# are logged and skipped.
MESSAGES = {
    "CustomEmailSender_SignUp": (
        "Your Emerald Workspace verification code",
        "Confirm your email",
        "Welcome to Emerald Workspace. Enter this code to finish creating your account:",
        "The code expires in 24 hours. If you didn't sign up, you can ignore this email.",
    ),
    "CustomEmailSender_ResendCode": (
        "Your Emerald Workspace verification code",
        "Confirm your email",
        "Here is your new verification code:",
        "The code expires in 24 hours. If you didn't ask for it, you can ignore this email.",
    ),
    "CustomEmailSender_ForgotPassword": (
        "Reset your Emerald Workspace password",
        "Reset your password",
        "Enter this code to choose a new password:",
        "The code expires in 1 hour. If you didn't ask to reset your password, you can ignore this "
        "email; your password stays the same.",
    ),
    "CustomEmailSender_UpdateUserAttribute": (
        "Confirm your new Emerald Workspace email",
        "Confirm your new email",
        "Enter this code to confirm this address for your Emerald Workspace account:",
        "If you didn't change your email, contact us by replying to this message.",
    ),
    "CustomEmailSender_VerifyUserAttribute": (
        "Your Emerald Workspace verification code",
        "Verify your email",
        "Enter this code to verify your email address:",
        "If you didn't ask for this, you can ignore this email.",
    ),
    "CustomEmailSender_Authentication": (
        "Your Emerald Workspace sign-in code",
        "Your sign-in code",
        "Enter this code to finish signing in:",
        "If you aren't signing in right now, change your password.",
    ),
    "CustomEmailSender_AdminCreateUser": (
        "Your Emerald Workspace account",
        "Your account is ready",
        "An Emerald Workspace account was created for you. Sign in with this temporary password:",
        "You'll choose your own password when you first sign in.",
    ),
}


def resend_api_key() -> str:
    global _api_key
    if _api_key is None:
        raw = secrets.get_secret_value(SecretId=os.environ["SECRET_ID"])["SecretString"].strip()
        value = raw
        if raw.startswith("{"):
            data = json.loads(raw)
            value = next((str(v) for k, v in data.items() if "key" in k.lower() and v), "")
        if not value:
            raise RuntimeError("The Resend secret holds no API key")
        _api_key = value.strip()
    return _api_key


def decrypt_code(encrypted: str) -> str:
    global _decrypt
    if _decrypt is None:
        import aws_encryption_sdk
        from aws_encryption_sdk.identifiers import CommitmentPolicy

        client = aws_encryption_sdk.EncryptionSDKClient(
            commitment_policy=CommitmentPolicy.REQUIRE_ENCRYPT_ALLOW_DECRYPT
        )
        provider = aws_encryption_sdk.StrictAwsKmsMasterKeyProvider(key_ids=[os.environ["KEY_ARN"]])

        def _decrypt(ciphertext: bytes) -> bytes:  # binds the module-level _decrypt (global above)
            plaintext, _header = client.decrypt(source=ciphertext, key_provider=provider)
            return plaintext

    return _decrypt(base64.b64decode(encrypted)).decode("utf-8")


def render(heading: str, intro: str, code: str, note: str, username: str | None) -> tuple[str, str]:
    safe = {k: html.escape(v) for k, v in {"heading": heading, "intro": intro, "code": code, "note": note}.items()}
    user_line = ""
    user_text = ""
    if username:
        user_line = f'<p style="margin:0 0 8px">Username: <strong>{html.escape(username)}</strong></p>'
        user_text = f"Username: {username}\n"
    body = f"""<!doctype html>
<html><body style="margin:0;padding:0;background:#f3f6f4;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#17241d">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6f4;padding:32px 12px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:{BRAND};padding:18px 28px;color:#ffffff;font-size:18px;font-weight:600">Emerald Workspace</td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 16px;font-size:22px;font-weight:600">{safe["heading"]}</h1>
<p style="margin:0 0 20px;line-height:1.5">{safe["intro"]}</p>
{user_line}
<p style="margin:0 0 24px;font-size:30px;font-weight:700;letter-spacing:6px;font-family:Menlo,Consolas,monospace;color:{BRAND}">{safe["code"]}</p>
<p style="margin:0;line-height:1.5;color:#55635b;font-size:14px">{safe["note"]}</p>
</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid #e4ebe7;color:#7a877f;font-size:12px">
Sent by <a href="{SITE_URL}" style="color:{BRAND}">Emerald Workspace</a>. We'll never ask for this code by phone or email.
</td></tr>
</table></td></tr></table></body></html>"""
    text = f"{heading}\n\n{intro}\n\n{user_text}{code}\n\n{note}\n\nEmerald Workspace - {SITE_URL}\n"
    return body, text


def send(to_address: str, subject: str, html_body: str, text_body: str) -> str:
    payload = {
        "from": os.environ["FROM_ADDRESS"],
        "to": [to_address],
        "subject": subject,
        "html": html_body,
        "text": text_body,
    }
    if os.environ.get("REPLY_TO"):
        payload["reply_to"] = os.environ["REPLY_TO"]
    request = urllib.request.Request(
        RESEND_URL,
        data=json.dumps(payload).encode("utf-8"),
        method="POST",
        headers={
            "Authorization": f"Bearer {resend_api_key()}",
            "Content-Type": "application/json",
            "User-Agent": "emerald-cognito-email-sender/1.0",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=8) as response:
            return str(json.loads(response.read() or b"{}").get("id", ""))
    except urllib.error.HTTPError as exc:
        detail = exc.read()[:300].decode("utf-8", "replace")
        # Resend's error text names the problem (quota, domain, key) without echoing the recipient.
        raise RuntimeError(f"Resend rejected the email: HTTP {exc.code} {detail}") from exc


def lambda_handler(event, context):
    trigger = event.get("triggerSource", "")
    message = MESSAGES.get(trigger)
    if message is None:
        logger.info("Skipping %s: no email is sent for this trigger", trigger)
        return event
    request = event.get("request") or {}
    to_address = (request.get("userAttributes") or {}).get("email", "").strip()
    encrypted = request.get("code")
    if not to_address or not encrypted:
        raise RuntimeError(f"{trigger} event has no email address or code")
    subject, heading, intro, note = message
    username = event.get("userName") if trigger == "CustomEmailSender_AdminCreateUser" else None
    html_body, text_body = render(heading, intro, decrypt_code(encrypted), note, username)
    message_id = send(to_address, subject, html_body, text_body)
    logger.info("Sent %s email, Resend id %s", trigger, message_id)
    return event
