"""Send portfolio reports through the Resend email API."""

from __future__ import annotations

import httpx

RESEND_URL = "https://api.resend.com/emails"


class ResendMailer:
    def __init__(self, *, api_key: str, from_address: str, reply_to: str = "", client: httpx.Client | None = None) -> None:
        if not api_key:
            raise ValueError("A Resend API key is required")
        if not from_address.strip():
            raise ValueError("Resend needs a From address on the verified domain (REPORT_EMAIL_FROM)")
        self._api_key = api_key
        self._from_address = from_address.strip()
        self._reply_to = reply_to.strip()
        self._client = client

    def send_html_email(
        self,
        *,
        to_address: str,
        subject: str,
        html_body: str,
        text_body: str,
        extra_headers: dict[str, str] | None = None,
    ) -> str:
        payload: dict[str, object] = {
            "from": self._from_address,
            "to": [to_address],
            "subject": subject,
            "html": html_body,
            "text": text_body,
        }
        if extra_headers:
            payload["headers"] = dict(extra_headers)
        if self._reply_to:
            payload["reply_to"] = self._reply_to
        headers = {"Authorization": f"Bearer {self._api_key}", "User-Agent": "emerald-workspace-api/1.0"}
        try:
            if self._client is not None:
                response = self._client.post(RESEND_URL, json=payload, headers=headers)
            else:
                with httpx.Client(timeout=10.0) as client:
                    response = client.post(RESEND_URL, json=payload, headers=headers)
        except httpx.HTTPError as exc:
            raise RuntimeError("Email delivery is temporarily unavailable.") from exc
        if response.status_code == 429:
            raise RuntimeError("Email sending is at its limit right now. Please try again later.")
        if response.status_code >= 400:
            try:
                message = str(response.json().get("message") or response.text)
            except ValueError:
                message = response.text
            raise RuntimeError(f"Email delivery failed ({message[:200]}).")
        try:
            return str(response.json().get("id") or "")
        except ValueError:
            return ""
