"""Enable "Continue with Google" on the Emerald Cognito user pool.

Reads the Google OAuth client from AWS Secrets Manager (never from the command
line or chat), then:
  1. creates or updates the Google identity provider on the user pool,
  2. adds Google to the web app client's sign-in providers,
  3. deploys the pre sign-up Lambda that links a first Google sign-in to an
     existing verified account (infra/cognito/google-link), and
  4. attaches that Lambda to the user pool.

Cognito's update APIs reset any setting that is left out, so every existing
setting is copied into each update, and the script fails if anything other
than the intended fields changed afterwards. Runs as a dry run unless --apply
is given.

    python scripts/configure_google_signin.py            # show the plan
    python scripts/configure_google_signin.py --apply    # make the changes
"""

import argparse
import copy
import io
import json
import sys
import time
import zipfile
from pathlib import Path

import boto3

REGION = "us-east-2"
POOL_ID = "us-east-2_yJRkTITZB"
CLIENT_ID = "6be8ltankqgkdjcajid2enthud"
SECRET_ID = "google-oauth"  # Secrets Manager secret holding client_id and client_secret
FUNCTION_NAME = "midas-cognito-google-link"
ROLE_NAME = "midas-cognito-google-link-role"
LAMBDA_SOURCE = Path(__file__).resolve().parents[1] / "infra" / "cognito" / "google-link" / "lambda_function.py"

CLIENT_FIELDS = [
    "ClientName", "RefreshTokenValidity", "AccessTokenValidity", "IdTokenValidity", "TokenValidityUnits",
    "ReadAttributes", "WriteAttributes", "ExplicitAuthFlows", "SupportedIdentityProviders", "CallbackURLs",
    "LogoutURLs", "DefaultRedirectURI", "AllowedOAuthFlows", "AllowedOAuthScopes", "AllowedOAuthFlowsUserPoolClient",
    "AnalyticsConfiguration", "PreventUserExistenceErrors", "EnableTokenRevocation",
    "EnablePropagateAdditionalUserContextData", "AuthSessionValidity", "RefreshTokenRotation",
]
POOL_FIELDS = [
    "Policies", "DeletionProtection", "LambdaConfig", "AutoVerifiedAttributes", "SmsVerificationMessage",
    "EmailVerificationMessage", "EmailVerificationSubject", "VerificationMessageTemplate", "SmsAuthenticationMessage",
    "UserAttributeUpdateSettings", "MfaConfiguration", "DeviceConfiguration", "EmailConfiguration", "SmsConfiguration",
    "UserPoolTags", "AdminCreateUserConfig", "UserPoolAddOns", "AccountRecoverySetting", "PoolName", "UserPoolTier",
]

session = boto3.session.Session(region_name=REGION)
cognito = session.client("cognito-idp")
secrets = session.client("secretsmanager")
iam = session.client("iam")
lambdas = session.client("lambda")
sts = session.client("sts")


def step(message: str) -> None:
    print(f"- {message}", flush=True)


def google_client() -> dict:
    try:
        value = json.loads(secrets.get_secret_value(SecretId=SECRET_ID)["SecretString"])
    except secrets.exceptions.ResourceNotFoundException:
        sys.exit(f"Secret {SECRET_ID} not found. Create it with client_id and client_secret first.")
    if not value.get("client_id") or not value.get("client_secret"):
        sys.exit(f"Secret {SECRET_ID} must contain client_id and client_secret.")
    return value


def ensure_identity_provider(apply: bool) -> None:
    oauth = google_client()
    details = {
        "client_id": oauth["client_id"],
        "client_secret": oauth["client_secret"],
        "authorize_scopes": "openid email profile",
    }
    mapping = {"email": "email", "email_verified": "email_verified", "name": "name", "username": "sub"}
    existing = [p["ProviderName"] for p in cognito.list_identity_providers(UserPoolId=POOL_ID)["Providers"]]
    action = "update" if "Google" in existing else "create"
    step(f"{action} Google identity provider (client {oauth['client_id'][:12]}…, scopes openid email profile)")
    if not apply:
        return
    if action == "create":
        cognito.create_identity_provider(
            UserPoolId=POOL_ID, ProviderName="Google", ProviderType="Google",
            ProviderDetails=details, AttributeMapping=mapping,
        )
    else:
        cognito.update_identity_provider(
            UserPoolId=POOL_ID, ProviderName="Google", ProviderDetails=details, AttributeMapping=mapping,
        )


def ensure_client_provider(apply: bool) -> None:
    client = cognito.describe_user_pool_client(UserPoolId=POOL_ID, ClientId=CLIENT_ID)["UserPoolClient"]
    providers = client.get("SupportedIdentityProviders", [])
    if "Google" in providers:
        step("web app client already offers Google")
        return
    step(f"add Google to web app client providers ({providers} -> {providers + ['Google']})")
    if not apply:
        return
    update = {key: client[key] for key in CLIENT_FIELDS if key in client}
    update["SupportedIdentityProviders"] = providers + ["Google"]
    cognito.update_user_pool_client(UserPoolId=POOL_ID, ClientId=CLIENT_ID, **update)
    after = cognito.describe_user_pool_client(UserPoolId=POOL_ID, ClientId=CLIENT_ID)["UserPoolClient"]
    changed = [k for k in CLIENT_FIELDS if k != "SupportedIdentityProviders" and client.get(k) != after.get(k)]
    if changed:
        sys.exit(f"Unexpected app client changes: {changed}. Review in the Cognito console.")


def ensure_role(apply: bool) -> str:
    account = sts.get_caller_identity()["Account"]
    pool_arn = f"arn:aws:cognito-idp:{REGION}:{account}:userpool/{POOL_ID}"
    role_arn = f"arn:aws:iam::{account}:role/{ROLE_NAME}"
    policy = {
        "Version": "2012-10-17",
        "Statement": [
            {"Effect": "Allow", "Action": ["cognito-idp:ListUsers", "cognito-idp:AdminLinkProviderForUser"], "Resource": pool_arn},
            {"Effect": "Allow", "Action": ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
             "Resource": f"arn:aws:logs:{REGION}:{account}:log-group:/aws/lambda/{FUNCTION_NAME}*"},
        ],
    }
    trust = {"Version": "2012-10-17", "Statement": [{"Effect": "Allow", "Principal": {"Service": "lambda.amazonaws.com"}, "Action": "sts:AssumeRole"}]}
    try:
        iam.get_role(RoleName=ROLE_NAME)
        step(f"update least-privilege policy on role {ROLE_NAME}")
        exists = True
    except iam.exceptions.NoSuchEntityException:
        step(f"create role {ROLE_NAME} (ListUsers + AdminLinkProviderForUser on this pool only, plus its own logs)")
        exists = False
    if apply:
        if not exists:
            iam.create_role(RoleName=ROLE_NAME, AssumeRolePolicyDocument=json.dumps(trust),
                            Description="Links first Google sign-in to an existing Emerald account")
            time.sleep(10)  # let IAM propagate before Lambda uses the role
        iam.put_role_policy(RoleName=ROLE_NAME, PolicyName="link-google-identity", PolicyDocument=json.dumps(policy))
    return role_arn


def ensure_function(apply: bool, role_arn: str) -> str:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("lambda_function.py", LAMBDA_SOURCE.read_text(encoding="utf-8"))
    code = buffer.getvalue()
    try:
        arn = lambdas.get_function(FunctionName=FUNCTION_NAME)["Configuration"]["FunctionArn"]
        step(f"update Lambda {FUNCTION_NAME} code")
        if apply:
            lambdas.update_function_code(FunctionName=FUNCTION_NAME, ZipFile=code)
        return arn
    except lambdas.exceptions.ResourceNotFoundException:
        step(f"create Lambda {FUNCTION_NAME} (python3.12, 128 MB, 5 s timeout) in {REGION}")
        if not apply:
            return f"arn:aws:lambda:{REGION}:<account>:function:{FUNCTION_NAME}"
        for attempt in range(6):
            try:
                arn = lambdas.create_function(
                    FunctionName=FUNCTION_NAME, Runtime="python3.12", Role=role_arn,
                    Handler="lambda_function.lambda_handler", Code={"ZipFile": code},
                    Timeout=5, MemorySize=128, Description="Cognito pre sign-up: link Google to existing account",
                )["FunctionArn"]
                break
            except lambdas.exceptions.InvalidParameterValueException:
                time.sleep(5 * (attempt + 1))  # role not assumable yet
        else:
            sys.exit("Lambda role was not ready; rerun the script.")
        account = sts.get_caller_identity()["Account"]
        lambdas.add_permission(
            FunctionName=FUNCTION_NAME, StatementId="cognito-pre-signup", Action="lambda:InvokeFunction",
            Principal="cognito-idp.amazonaws.com",
            SourceArn=f"arn:aws:cognito-idp:{REGION}:{account}:userpool/{POOL_ID}",
        )
        lambdas.get_waiter("function_active_v2").wait(FunctionName=FUNCTION_NAME)
        return arn


def ensure_trigger(apply: bool, function_arn: str) -> None:
    pool = cognito.describe_user_pool(UserPoolId=POOL_ID)["UserPool"]
    if pool.get("LambdaConfig", {}).get("PreSignUp") == function_arn:
        step("pre sign-up trigger already attached")
        return
    if pool.get("LambdaConfig", {}).get("PreSignUp"):
        sys.exit("A different pre sign-up trigger is already attached; not replacing it.")
    step("attach pre sign-up trigger to the user pool (all other pool settings copied unchanged)")
    if not apply:
        return
    mfa_before = cognito.get_user_pool_mfa_config(UserPoolId=POOL_ID)
    # Deep copy: the update is edited below, and `pool` must stay as the "before" for the check.
    update = copy.deepcopy({key: pool[key] for key in POOL_FIELDS if key in pool})
    update["LambdaConfig"] = {**pool.get("LambdaConfig", {}), "PreSignUp": function_arn}
    # Fields Cognito returns but rejects on update.
    update.get("AdminCreateUserConfig", {}).pop("UnusedAccountValidityDays", None)
    cognito.update_user_pool(UserPoolId=POOL_ID, **update)
    after = cognito.describe_user_pool(UserPoolId=POOL_ID)["UserPool"]
    changed = [k for k in POOL_FIELDS if k != "LambdaConfig" and pool.get(k) != after.get(k)]
    mfa_after = cognito.get_user_pool_mfa_config(UserPoolId=POOL_ID)
    for key in ("ResponseMetadata",):
        mfa_before.pop(key, None)
        mfa_after.pop(key, None)
    if changed or mfa_before != mfa_after:
        sys.exit(f"Unexpected user pool changes: {changed or 'MFA configuration'}. Review in the Cognito console.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true", help="make the changes (default is a dry run)")
    args = parser.parse_args()
    print("Applying changes:" if args.apply else "Dry run (no changes). Planned steps:")
    ensure_identity_provider(args.apply)
    ensure_client_provider(args.apply)
    role_arn = ensure_role(args.apply)
    function_arn = ensure_function(args.apply, role_arn)
    ensure_trigger(args.apply, function_arn)
    print("Done." if args.apply else "Run again with --apply to make these changes.")


if __name__ == "__main__":
    main()
