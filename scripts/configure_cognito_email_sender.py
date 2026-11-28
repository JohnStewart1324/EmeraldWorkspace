"""Send Cognito's account emails through Resend with a custom email sender Lambda.

Cognito's built-in sender allows only about 50 emails a day for the whole pool,
and SES production access was declined, so Cognito hands each email (sign-up
and resend codes, password resets, attribute verification, invitations) to the
Lambda in infra/cognito/email-sender, which sends it through Resend from
``Emerald Workspace <no-reply@emeraldworkspace.com>``.

The script, in us-east-2:
  1. creates a KMS key (alias/midas-cognito-email-sender) that only Cognito, for
     this pool, may encrypt with; Cognito encrypts each code before the Lambda
     sees it,
  2. creates a least-privilege role (its own logs, decrypt with that key, read
     the Resend secret),
  3. packages the Lambda with the AWS Encryption SDK (Linux wheels) and deploys
     it,
  4. attaches it to the user pool as the custom email sender.

Cognito's update call resets omitted fields, so every other pool setting is
copied unchanged and compared afterwards, including MFA and passkey settings.

Once attached, Cognito no longer sends account email itself: if the Lambda or
Resend fails, nobody gets codes. ``scripts/configure_alerts.py`` alarms on its
errors, and ``--revert`` returns to Cognito's built-in sender in one step.

Usage (needs exported AWS credentials; in Git Bash also export
MSYS2_ENV_CONV_EXCL='*' so the secret key isn't rewritten as a path):
  python scripts/configure_cognito_email_sender.py                   # show the plan
  python scripts/configure_cognito_email_sender.py --deploy          # key, role, Lambda (pool unchanged)
  python scripts/configure_cognito_email_sender.py --test you@x.com  # send a sample code email via the Lambda
  python scripts/configure_cognito_email_sender.py --apply           # deploy and attach to the pool
  python scripts/configure_cognito_email_sender.py --revert          # detach; Cognito sends again (~50/day)
"""

from __future__ import annotations

import argparse
import base64
import copy
import io
import json
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

import boto3

REGION = "us-east-2"
POOL_ID = "us-east-2_yJRkTITZB"
SECRET_ID = "resend-api-key"
FUNCTION_NAME = "midas-cognito-email-sender"
ROLE_NAME = "midas-cognito-email-sender-role"
KEY_ALIAS = "alias/midas-cognito-email-sender"
FROM_ADDRESS = "Emerald Workspace <no-reply@emeraldworkspace.com>"
REPLY_TO = "emeraldworkspacehelp@gmail.com"
SOURCE_DIR = Path(__file__).resolve().parents[1] / "infra" / "cognito" / "email-sender"
# Pure-Python and manylinux wheels for the python3.12 x86_64 runtime; boto3 comes with Lambda.
PACKAGES = ["aws-encryption-sdk==3.3.0", "cryptography>=42,<46", "cffi", "pycparser", "attrs", "wrapt"]
POOL_FIELDS = [
    "Policies", "DeletionProtection", "LambdaConfig", "AutoVerifiedAttributes", "SmsVerificationMessage",
    "EmailVerificationMessage", "EmailVerificationSubject", "VerificationMessageTemplate", "SmsAuthenticationMessage",
    "UserAttributeUpdateSettings", "MfaConfiguration", "DeviceConfiguration", "EmailConfiguration", "SmsConfiguration",
    "UserPoolTags", "AdminCreateUserConfig", "UserPoolAddOns", "AccountRecoverySetting", "PoolName", "UserPoolTier",
]

session = boto3.session.Session(region_name=REGION)
cognito = session.client("cognito-idp")
kms = session.client("kms")
iam = session.client("iam")
lambdas = session.client("lambda")
secrets = session.client("secretsmanager")
account = session.client("sts").get_caller_identity()["Account"]
POOL_ARN = f"arn:aws:cognito-idp:{REGION}:{account}:userpool/{POOL_ID}"


def step(message: str) -> None:
    print(f"- {message}", flush=True)


def ensure_key(apply: bool) -> str | None:
    try:
        key_arn = kms.describe_key(KeyId=KEY_ALIAS)["KeyMetadata"]["Arn"]
        step(f"KMS key {KEY_ALIAS} exists")
        return key_arn
    except kms.exceptions.NotFoundException:
        pass
    step(f"create KMS key {KEY_ALIAS} (symmetric; Cognito may only encrypt, and only for this pool)")
    if not apply:
        return None
    policy = {
        "Version": "2012-10-17",
        "Statement": [
            {"Sid": "AccountAdministers", "Effect": "Allow",
             "Principal": {"AWS": f"arn:aws:iam::{account}:root"}, "Action": "kms:*", "Resource": "*"},
            {"Sid": "CognitoEncryptsCodes", "Effect": "Allow",
             "Principal": {"Service": "cognito-idp.amazonaws.com"},
             "Action": ["kms:Encrypt", "kms:GenerateDataKey"], "Resource": "*",
             "Condition": {"StringEquals": {"aws:SourceAccount": account}, "ArnLike": {"aws:SourceArn": POOL_ARN}}},
        ],
    }
    key_arn = kms.create_key(
        Description="Encrypts Cognito one-time codes for the Emerald custom email sender",
        KeyUsage="ENCRYPT_DECRYPT", KeySpec="SYMMETRIC_DEFAULT", Policy=json.dumps(policy),
        Tags=[{"TagKey": "project", "TagValue": "emerald"}],
    )["KeyMetadata"]["Arn"]
    kms.create_alias(AliasName=KEY_ALIAS, TargetKeyId=key_arn)
    return key_arn


def ensure_role(apply: bool, key_arn: str | None) -> str:
    role_arn = f"arn:aws:iam::{account}:role/{ROLE_NAME}"
    secret_arn = secrets.describe_secret(SecretId=SECRET_ID)["ARN"]
    policy = {
        "Version": "2012-10-17",
        "Statement": [
            {"Effect": "Allow", "Action": "kms:Decrypt", "Resource": key_arn or "*"},
            {"Effect": "Allow", "Action": "secretsmanager:GetSecretValue", "Resource": secret_arn},
            {"Effect": "Allow", "Action": ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
             "Resource": f"arn:aws:logs:{REGION}:{account}:log-group:/aws/lambda/{FUNCTION_NAME}*"},
        ],
    }
    trust = {"Version": "2012-10-17", "Statement": [
        {"Effect": "Allow", "Principal": {"Service": "lambda.amazonaws.com"}, "Action": "sts:AssumeRole"}]}
    try:
        iam.get_role(RoleName=ROLE_NAME)
        step(f"update policy on role {ROLE_NAME}")
        exists = True
    except iam.exceptions.NoSuchEntityException:
        step(f"create role {ROLE_NAME} (decrypt with the key, read {SECRET_ID}, write its own logs)")
        exists = False
    if apply:
        if not exists:
            iam.create_role(RoleName=ROLE_NAME, AssumeRolePolicyDocument=json.dumps(trust),
                            Description="Emerald Cognito custom email sender (Resend)")
            time.sleep(10)  # let IAM propagate before Lambda uses the role
        iam.put_role_policy(RoleName=ROLE_NAME, PolicyName="send-account-email", PolicyDocument=json.dumps(policy))
    return role_arn


def pip_install(target: str, packages: list[str], *, for_lambda: bool) -> None:
    """Install with uv when present (the project venv has no pip), else pip."""
    if shutil.which("uv"):
        command = ["uv", "pip", "install", "--quiet", "--target", target]
        if for_lambda:
            command += ["--no-deps", "--python-platform", "x86_64-manylinux2014", "--python-version", "3.12",
                        "--only-binary", ":all:"]
        else:
            command += ["--python", sys.executable]
    else:
        command = [sys.executable, "-m", "pip", "install", "--quiet", "--target", target]
        if for_lambda:
            command += ["--no-deps", "--platform", "manylinux2014_x86_64", "--implementation", "cp",
                        "--python-version", "3.12", "--only-binary=:all:"]
    subprocess.run([*command, *packages], check=True)


def build_package() -> bytes:
    with tempfile.TemporaryDirectory() as target:
        pip_install(target, PACKAGES, for_lambda=True)
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("lambda_function.py", (SOURCE_DIR / "lambda_function.py").read_text(encoding="utf-8"))
            for path in sorted(Path(target).rglob("*")):
                if path.is_file() and "__pycache__" not in path.parts:
                    archive.write(path, path.relative_to(target).as_posix())
        return buffer.getvalue()


def ensure_function(apply: bool, role_arn: str, key_arn: str | None) -> str:
    environment = {"Variables": {
        "KEY_ARN": key_arn or "<new key>", "SECRET_ID": SECRET_ID, "FROM_ADDRESS": FROM_ADDRESS, "REPLY_TO": REPLY_TO,
    }}
    try:
        arn = lambdas.get_function(FunctionName=FUNCTION_NAME)["Configuration"]["FunctionArn"]
        exists = True
        step(f"update Lambda {FUNCTION_NAME} code and settings")
    except lambdas.exceptions.ResourceNotFoundException:
        arn = f"arn:aws:lambda:{REGION}:{account}:function:{FUNCTION_NAME}"
        exists = False
        step(f"create Lambda {FUNCTION_NAME} (python3.12, 256 MB, 10 s timeout) in {REGION}")
    if not apply:
        return arn
    code = build_package()
    step(f"package built ({len(code) // 1024} KB)")
    if exists:
        lambdas.update_function_code(FunctionName=FUNCTION_NAME, ZipFile=code)
        lambdas.get_waiter("function_updated_v2").wait(FunctionName=FUNCTION_NAME)
        lambdas.update_function_configuration(FunctionName=FUNCTION_NAME, Environment=environment, Timeout=10, MemorySize=256)
        lambdas.get_waiter("function_updated_v2").wait(FunctionName=FUNCTION_NAME)
        return arn
    for attempt in range(6):
        try:
            arn = lambdas.create_function(
                FunctionName=FUNCTION_NAME, Runtime="python3.12", Role=role_arn,
                Handler="lambda_function.lambda_handler", Code={"ZipFile": code}, Timeout=10, MemorySize=256,
                Environment=environment, Description="Cognito custom email sender: account emails via Resend",
                Tags={"project": "emerald"},
            )["FunctionArn"]
            break
        except lambdas.exceptions.InvalidParameterValueException:
            time.sleep(5 * (attempt + 1))  # role not assumable yet
    else:
        sys.exit("Lambda role was not ready; rerun the script.")
    lambdas.add_permission(
        FunctionName=FUNCTION_NAME, StatementId="cognito-custom-email-sender", Action="lambda:InvokeFunction",
        Principal="cognito-idp.amazonaws.com", SourceArn=POOL_ARN, SourceAccount=account,
    )
    lambdas.get_waiter("function_active_v2").wait(FunctionName=FUNCTION_NAME)
    return arn


def update_lambda_config(lambda_config: dict) -> None:
    pool = cognito.describe_user_pool(UserPoolId=POOL_ID)["UserPool"]
    mfa_before = cognito.get_user_pool_mfa_config(UserPoolId=POOL_ID)
    # Deep copy: `pool` must stay unchanged as the "before" for the comparison.
    update = copy.deepcopy({key: pool[key] for key in POOL_FIELDS if key in pool})
    update["LambdaConfig"] = lambda_config
    update.get("AdminCreateUserConfig", {}).pop("UnusedAccountValidityDays", None)
    cognito.update_user_pool(UserPoolId=POOL_ID, **update)
    after = cognito.describe_user_pool(UserPoolId=POOL_ID)["UserPool"]
    mfa_after = cognito.get_user_pool_mfa_config(UserPoolId=POOL_ID)
    mfa_before.pop("ResponseMetadata", None)
    mfa_after.pop("ResponseMetadata", None)
    changed = [k for k in POOL_FIELDS if k != "LambdaConfig" and pool.get(k) != after.get(k)]
    if changed or mfa_before != mfa_after:
        sys.exit(f"Unexpected user pool changes: {changed or 'MFA/passkey configuration'}. Review in the Cognito console.")
    print("Lambda triggers now:", json.dumps(after.get("LambdaConfig"), indent=2))


def attach(function_arn: str, key_arn: str) -> None:
    current = cognito.describe_user_pool(UserPoolId=POOL_ID)["UserPool"].get("LambdaConfig", {})
    sender = current.get("CustomEmailSender", {}).get("LambdaArn")
    if sender == function_arn and current.get("KMSKeyID") == key_arn:
        step("custom email sender already attached")
        return
    if sender and sender != function_arn:
        sys.exit(f"A different custom email sender is attached ({sender}); not replacing it.")
    step("attach custom email sender to the user pool (all other pool settings copied unchanged)")
    update_lambda_config({**current, "CustomEmailSender": {"LambdaVersion": "V1_0", "LambdaArn": function_arn},
                          "KMSKeyID": key_arn})


def revert() -> None:
    current = cognito.describe_user_pool(UserPoolId=POOL_ID)["UserPool"].get("LambdaConfig", {})
    if "CustomEmailSender" not in current:
        step("no custom email sender attached; Cognito already sends its own email")
        return
    step("detach the custom email sender; Cognito's built-in sender (about 50 emails a day) takes over")
    keep = {k: v for k, v in current.items() if k not in {"CustomEmailSender", "KMSKeyID"}}
    if "CustomSMSSender" in current:  # the SMS sender shares the key
        keep["KMSKeyID"] = current["KMSKeyID"]
    update_lambda_config(keep)


def send_test(address: str, key_arn: str) -> None:
    """Encrypt a sample code the way Cognito does and invoke the deployed Lambda with it."""
    with tempfile.TemporaryDirectory() as target:
        pip_install(target, ["aws-encryption-sdk==3.3.0"], for_lambda=False)
        sys.path.insert(0, target)
        import aws_encryption_sdk
        from aws_encryption_sdk.identifiers import CommitmentPolicy

        client = aws_encryption_sdk.EncryptionSDKClient(commitment_policy=CommitmentPolicy.REQUIRE_ENCRYPT_ALLOW_DECRYPT)
        provider = aws_encryption_sdk.StrictAwsKmsMasterKeyProvider(key_ids=[key_arn])
        ciphertext, _ = client.encrypt(source=b"123456", key_provider=provider)
    event = {
        "version": "1", "region": REGION, "userPoolId": POOL_ID, "userName": "test-user",
        "triggerSource": "CustomEmailSender_ResendCode",
        "request": {"type": "customEmailSenderRequestV1", "code": base64.b64encode(ciphertext).decode(),
                    "userAttributes": {"email": address}, "clientMetadata": {}},
    }
    response = lambdas.invoke(FunctionName=FUNCTION_NAME, Payload=json.dumps(event).encode())
    payload = response["Payload"].read().decode()
    if response.get("FunctionError"):
        sys.exit(f"Lambda failed: {payload}")
    step(f"sample code email (code 123456) sent to {address}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--deploy", action="store_true", help="create/update key, role and Lambda only")
    group.add_argument("--apply", action="store_true", help="deploy and attach to the user pool")
    group.add_argument("--revert", action="store_true", help="detach and return to Cognito's built-in sender")
    group.add_argument("--test", metavar="EMAIL", help="send a sample code email through the deployed Lambda")
    args = parser.parse_args()

    if args.revert:
        revert()
        return
    if args.test:
        send_test(args.test, kms.describe_key(KeyId=KEY_ALIAS)["KeyMetadata"]["Arn"])
        return
    write = args.deploy or args.apply
    key_arn = ensure_key(write)
    role_arn = ensure_role(write, key_arn)
    function_arn = ensure_function(write, role_arn, key_arn)
    if args.apply:
        attach(function_arn, key_arn)
    elif not write:
        step("attach custom email sender to the user pool (with --apply)")
        print("Plan only; rerun with --deploy, then --test, then --apply.")


if __name__ == "__main__":
    main()
