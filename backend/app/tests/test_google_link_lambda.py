"""The Google linking trigger must only join accounts when it is clearly safe."""

import importlib.util
from pathlib import Path

import pytest

SOURCE = Path(__file__).resolve().parents[2] / "infra" / "cognito" / "google-link" / "lambda_function.py"


class FakeCognito:
    def __init__(self, users):
        self.users = users
        self.links = []

    def list_users(self, **kwargs):
        return {"Users": self.users}

    def admin_link_provider_for_user(self, **kwargs):
        self.links.append(kwargs)


def user(username="existing-user", status="CONFIRMED", email="person@example.com", verified="true"):
    return {
        "Username": username,
        "UserStatus": status,
        "Attributes": [{"Name": "email", "Value": email}, {"Name": "email_verified", "Value": verified}],
    }


def event(trigger="PreSignUp_ExternalProvider", email="Person@Example.com", verified="true"):
    return {
        "triggerSource": trigger,
        "userPoolId": "pool",
        "userName": "Google_1234567890",
        "request": {"userAttributes": {"email": email, "email_verified": verified}},
    }


@pytest.fixture
def load(monkeypatch):
    # Fake credentials so creating the client never touches a real AWS login.
    monkeypatch.setenv("AWS_DEFAULT_REGION", "us-east-2")
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    monkeypatch.delenv("AWS_PROFILE", raising=False)

    def _load(users):
        spec = importlib.util.spec_from_file_location("google_link", SOURCE)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        module.cognito = FakeCognito(users)
        return module

    return _load


def test_links_google_to_the_one_matching_confirmed_verified_account(load):
    module = load([user()])
    assert module.lambda_handler(event(), None)["userName"] == "Google_1234567890"
    (link,) = module.cognito.links
    assert link["DestinationUser"] == {"ProviderName": "Cognito", "ProviderAttributeValue": "existing-user"}
    assert link["SourceUser"]["ProviderName"] == "Google"
    assert link["SourceUser"]["ProviderAttributeValue"] == "1234567890"


@pytest.mark.parametrize(
    ("users", "incoming"),
    [
        ([user(status="UNCONFIRMED")], event()),  # someone pre-registered the address but never verified it
        ([user(verified="false")], event()),
        ([user()], event(verified="false")),  # Google did not verify the email
        ([], event()),
        ([user()], event(email='person"@example.com')),
    ],
)
def test_does_not_link_when_it_is_not_clearly_the_same_person(load, users, incoming):
    module = load(users)
    module.lambda_handler(incoming, None)
    assert module.cognito.links == []


def test_google_sign_in_matching_several_accounts_stops_with_a_clear_reason(load):
    module = load([user(), user(username="second")])
    with pytest.raises(module.SignUpRejected, match="DUPLICATE_ACCOUNTS"):
        module.lambda_handler(event(), None)
    assert module.cognito.links == []


def test_email_sign_up_is_refused_when_the_address_already_has_an_account(load):
    module = load([user()])
    with pytest.raises(module.SignUpRejected, match="EMAIL_IN_USE"):
        module.lambda_handler(event(trigger="PreSignUp_SignUp"), None)


def test_email_sign_up_is_refused_when_the_address_signs_in_with_google(load):
    module = load([user(username="Google_123", status="EXTERNAL_PROVIDER")])
    with pytest.raises(module.SignUpRejected, match="GOOGLE_ACCOUNT_EXISTS"):
        module.lambda_handler(event(trigger="PreSignUp_SignUp"), None)


def test_email_sign_up_is_allowed_for_new_or_abandoned_addresses(load):
    for existing in ([], [user(status="UNCONFIRMED")]):
        module = load(existing)
        assert module.lambda_handler(event(trigger="PreSignUp_SignUp"), None)["triggerSource"] == "PreSignUp_SignUp"
