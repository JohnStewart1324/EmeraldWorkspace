"""Send portfolio reports through Amazon SES."""

from __future__ import annotations

import boto3
from botocore.exceptions import BotoCoreError, ClientError


class SesMailer:
    def __init__(self, *, region: str, from_address: str = "", client=None) -> None:
        self._region = region
        self._from_address = from_address.strip()
        self._client = client

    def _ses_client(self):
        if self._client is None:
            self._client = boto3.client("sesv2", region_name=self._region)
        return self._client

    def send_html_email(
        self,
        *,
        to_address: str,
        subject: str,
        html_body: str,
        text_body: str,
    ) -> str:
        sender = self._from_address or to_address
        try:
            response = self._ses_client().send_email(
                FromEmailAddress=sender,
                Destination={"ToAddresses": [to_address]},
                Content={
                    "Simple": {
                        "Subject": {"Data": subject, "Charset": "UTF-8"},
                        "Body": {
                            "Html": {"Data": html_body, "Charset": "UTF-8"},
                            "Text": {"Data": text_body, "Charset": "UTF-8"},
                        },
                    }
                },
            )
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code", "")
            message = exc.response.get("Error", {}).get("Message", str(exc))
            if code in {"MessageRejected", "MailFromDomainNotVerified", "InvalidParameterValue"}:
                raise RuntimeError(
                    "Email could not be sent. Confirm the account email is verified for sending "
                    f"in Amazon SES ({message})."
                ) from exc
            raise RuntimeError(f"Email delivery failed ({message}).") from exc
        except BotoCoreError as exc:
            raise RuntimeError("Email delivery is temporarily unavailable.") from exc
        return str(response.get("MessageId") or "")


def send_portfolio_report_email(
    *,
    region: str,
    to_address: str,
    subject: str,
    html_body: str,
    text_body: str,
    from_address: str = "",
    resend_api_key: str = "",
    reply_to: str = "",
) -> str:
    if resend_api_key:
        from app.infrastructure.email.resend_mailer import ResendMailer

        return ResendMailer(api_key=resend_api_key, from_address=from_address, reply_to=reply_to).send_html_email(
            to_address=to_address,
            subject=subject,
            html_body=html_body,
            text_body=text_body,
        )
    return SesMailer(region=region, from_address=from_address).send_html_email(
        to_address=to_address,
        subject=subject,
        html_body=html_body,
        text_body=text_body,
    )
