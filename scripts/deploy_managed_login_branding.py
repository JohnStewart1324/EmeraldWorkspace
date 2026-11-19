"""Apply Emerald branding to the Cognito managed login pages (sign-in, sign-up, reset).

Managed login replaced the classic hosted UI so the Google button, the "or"
divider and the email form stack in one column. Its look comes from:
  - infra/cognito/managed-login-settings.json (colours, layout, logo placement)
  - the Emerald logo PNG from scripts/build-managed-login-logo.py
  - frontend/public/favicon.ico and emerald-favicon.svg

Branding only: this never changes the app client, user pool, domain, Google
provider, MFA or password policy.

    python scripts/deploy_managed_login_branding.py
"""

import json
import subprocess
import sys
import tempfile
from pathlib import Path

import boto3

REGION = "us-east-2"
POOL_ID = "us-east-2_yJRkTITZB"
CLIENT_ID = "6be8ltankqgkdjcajid2enthud"
ROOT = Path(__file__).resolve().parents[1]
SETTINGS = ROOT / "infra" / "cognito" / "managed-login-settings.json"


def build_logo(directory: Path) -> bytes:
    """Horizontal 4:1 logo sized for managed login's 60 x 240 px logo slot."""
    path = directory / "emerald-logo.png"
    subprocess.run([sys.executable, str(ROOT / "scripts" / "build-managed-login-logo.py"), str(path)], check=True)
    return path.read_bytes()


def main() -> None:
    cognito = boto3.client("cognito-idp", region_name=REGION)
    settings = json.loads(SETTINGS.read_text(encoding="utf-8"))
    with tempfile.TemporaryDirectory() as directory:
        logo = build_logo(Path(directory))
    public = ROOT / "frontend" / "public"
    assets = [
        {"Category": "FORM_LOGO", "ColorMode": "LIGHT", "Extension": "PNG", "Bytes": logo},
        {"Category": "FAVICON_ICO", "ColorMode": "LIGHT", "Extension": "ICO", "Bytes": (public / "favicon.ico").read_bytes()},
        {"Category": "FAVICON_SVG", "ColorMode": "LIGHT", "Extension": "SVG", "Bytes": (public / "emerald-favicon.svg").read_bytes()},
    ]
    current = cognito.describe_managed_login_branding_by_client(UserPoolId=POOL_ID, ClientId=CLIENT_ID)["ManagedLoginBranding"]
    cognito.update_managed_login_branding(
        UserPoolId=POOL_ID,
        ManagedLoginBrandingId=current["ManagedLoginBrandingId"],
        UseCognitoProvidedValues=False,
        Settings=settings,
        Assets=assets,
    )
    applied = cognito.describe_managed_login_branding_by_client(UserPoolId=POOL_ID, ClientId=CLIENT_ID)["ManagedLoginBranding"]
    primary = applied["Settings"]["components"]["primaryButton"]["lightMode"]["defaults"]["backgroundColor"]
    if primary != settings["components"]["primaryButton"]["lightMode"]["defaults"]["backgroundColor"]:
        sys.exit("Cognito did not keep the Emerald settings; check the branding in the console.")
    print(f"Applied Emerald managed login branding ({len(assets)} assets). Pages update within about a minute.")


if __name__ == "__main__":
    main()
