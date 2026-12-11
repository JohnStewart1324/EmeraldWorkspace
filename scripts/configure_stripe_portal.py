"""Set up Stripe's customer billing portal, where subscribers cancel, change card and see invoices.

The app's "Manage billing" button (POST /api/billing/portal) opens a portal session without
naming a configuration, so Stripe uses the account's default one. This script creates that
default, or updates it if it exists.

What the portal allows:
- cancel, effective at the end of the current period (or of a free trial, so no charge);
- update the payment method;
- view invoices.
Plan switching stays off: the app reads the plan from subscription metadata, which a portal
plan switch would not update.

Usage (from the repo root, with AWS credentials exported):
    .venv/Scripts/python.exe scripts/configure_stripe_portal.py          # show current state
    .venv/Scripts/python.exe scripts/configure_stripe_portal.py --apply  # create or update
"""

from __future__ import annotations

import argparse
import json

import boto3
import stripe

REGION = "us-east-2"
SECRET_ID = "midas/stripe/live-secret-key"
SITE = "https://www.emeraldworkspace.com"

FEATURES = {
    "subscription_cancel": {
        "enabled": True,
        "mode": "at_period_end",
        "proration_behavior": "none",
        "cancellation_reason": {
            "enabled": True,
            "options": ["too_expensive", "missing_features", "switched_service", "unused", "other"],
        },
    },
    "payment_method_update": {"enabled": True},
    "invoice_history": {"enabled": True},
    "customer_update": {"enabled": False},
    "subscription_update": {"enabled": False},
}


def _secret_key() -> str:
    raw = boto3.client("secretsmanager", region_name=REGION).get_secret_value(SecretId=SECRET_ID)["SecretString"]
    try:
        parsed = json.loads(raw)
    except ValueError:
        return raw.strip()
    return parsed.get("secret_key") or parsed.get("STRIPE_SECRET_KEY") or next(iter(parsed.values()))


def _describe(config) -> str:
    f = config.features
    return (
        f"{config.id} default={config.is_default} active={config.active} "
        f"cancel={f.subscription_cancel.enabled}/{f.subscription_cancel.mode} "
        f"card_update={f.payment_method_update.enabled} invoices={f.invoice_history.enabled} "
        f"plan_switch={f.subscription_update.enabled} return={config.default_return_url}"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--apply", action="store_true", help="create or update the default portal configuration")
    args = parser.parse_args()

    client = stripe.StripeClient(_secret_key())
    configs = client.v1.billing_portal.configurations.list({"limit": 20}).data
    default = next((c for c in configs if c.is_default), None)
    print("Current:", _describe(default) if default else "no default portal configuration")
    if not args.apply:
        return

    params = {
        "business_profile": {
            "headline": "Emerald Workspace: manage your subscription",
            "privacy_policy_url": f"{SITE}/privacy",
            "terms_of_service_url": f"{SITE}/terms",
        },
        "default_return_url": f"{SITE}/",
        "features": FEATURES,
    }
    if default:
        updated = client.v1.billing_portal.configurations.update(default.id, params)
    else:
        # The first configuration created on an account becomes its default.
        updated = client.v1.billing_portal.configurations.create(params)
    print("Now:    ", _describe(updated))


if __name__ == "__main__":
    main()
