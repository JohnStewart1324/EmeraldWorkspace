"""Set up the daily cleanup of old pre-release RDS snapshots (us-east-2).

Creates or updates, in the project's selected Region only:
  * IAM role ``midas-rds-snapshot-cleanup-role``: list the instance's snapshots,
    delete only snapshots named ``midas-postgres-pre*`` (both ``-pre-`` and ``-predeploy`` names), and write its own logs
  * Lambda ``midas-rds-snapshot-cleanup`` from infra/rds-snapshot-cleanup
  * EventBridge rule ``midas-rds-snapshot-cleanup-daily`` (09:00 UTC daily)
  * a 30-day retention on the function's log group

Usage (needs exported AWS credentials):
  python scripts/configure_snapshot_cleanup.py            # show the plan only
  python scripts/configure_snapshot_cleanup.py --apply    # make the changes
  python scripts/configure_snapshot_cleanup.py --dry-run  # invoke once without deleting
"""

from __future__ import annotations

import io
import json
import sys
import time
import zipfile
from pathlib import Path

import boto3

REGION = "us-east-2"
DB_INSTANCE = "midas-postgres"
PREFIX = "midas-postgres-pre"  # covers midas-postgres-pre-* and midas-postgres-predeploy*
KEEP_DAYS = "30"
KEEP_MIN = "5"
FUNCTION_NAME = "midas-rds-snapshot-cleanup"
ROLE_NAME = f"{FUNCTION_NAME}-role"
RULE_NAME = f"{FUNCTION_NAME}-daily"
SCHEDULE = "cron(0 9 * * ? *)"
SOURCE = Path(__file__).resolve().parents[1] / "infra" / "rds-snapshot-cleanup" / "lambda_function.py"

session = boto3.session.Session(region_name=REGION)
iam = session.client("iam")
lambdas = session.client("lambda")
events = session.client("events")
logs = session.client("logs")
sts = session.client("sts")
ENVIRONMENT = {
    "DB_INSTANCE": DB_INSTANCE,
    "PREFIX": PREFIX,
    "KEEP_DAYS": KEEP_DAYS,
    "KEEP_MIN": KEEP_MIN,
    "DRY_RUN": "false",
}


def step(message: str) -> None:
    print(f"- {message}")


def ensure_role(apply: bool, account: str) -> str:
    role_arn = f"arn:aws:iam::{account}:role/{ROLE_NAME}"
    policy = {
        "Version": "2012-10-17",
        "Statement": [
            {
                "Sid": "ListSnapshots",
                "Effect": "Allow",
                "Action": "rds:DescribeDBSnapshots",
                "Resource": [
                    f"arn:aws:rds:{REGION}:{account}:db:{DB_INSTANCE}",
                    f"arn:aws:rds:{REGION}:{account}:snapshot:*",
                ],
            },
            {
                "Sid": "DeleteOnlyPreReleaseSnapshots",
                "Effect": "Allow",
                "Action": "rds:DeleteDBSnapshot",
                "Resource": f"arn:aws:rds:{REGION}:{account}:snapshot:{PREFIX}*",
            },
            {
                "Sid": "OwnLogs",
                "Effect": "Allow",
                "Action": ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
                "Resource": f"arn:aws:logs:{REGION}:{account}:log-group:/aws/lambda/{FUNCTION_NAME}*",
            },
        ],
    }
    trust = {
        "Version": "2012-10-17",
        "Statement": [{"Effect": "Allow", "Principal": {"Service": "lambda.amazonaws.com"}, "Action": "sts:AssumeRole"}],
    }
    try:
        iam.get_role(RoleName=ROLE_NAME)
        step(f"update least-privilege policy on role {ROLE_NAME}")
        exists = True
    except iam.exceptions.NoSuchEntityException:
        step(f"create role {ROLE_NAME} (list snapshots; delete only {PREFIX}*; own logs)")
        exists = False
    if apply:
        if not exists:
            iam.create_role(
                RoleName=ROLE_NAME,
                AssumeRolePolicyDocument=json.dumps(trust),
                Description="Deletes pre-release RDS snapshots older than 30 days",
            )
            time.sleep(10)  # let IAM propagate before Lambda uses the role
        iam.put_role_policy(RoleName=ROLE_NAME, PolicyName="prune-pre-release-snapshots", PolicyDocument=json.dumps(policy))
    return role_arn


def ensure_function(apply: bool, role_arn: str) -> str:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("lambda_function.py", SOURCE.read_text(encoding="utf-8"))
    code = buffer.getvalue()
    try:
        arn = lambdas.get_function(FunctionName=FUNCTION_NAME)["Configuration"]["FunctionArn"]
        step(f"update Lambda {FUNCTION_NAME} code and settings")
        if apply:
            lambdas.update_function_code(FunctionName=FUNCTION_NAME, ZipFile=code)
            lambdas.get_waiter("function_updated_v2").wait(FunctionName=FUNCTION_NAME)
            lambdas.update_function_configuration(FunctionName=FUNCTION_NAME, Environment={"Variables": ENVIRONMENT})
            lambdas.get_waiter("function_updated_v2").wait(FunctionName=FUNCTION_NAME)
        return arn
    except lambdas.exceptions.ResourceNotFoundException:
        step(f"create Lambda {FUNCTION_NAME} (python3.12, 128 MB, 60 s) keeping {KEEP_DAYS} days / newest {KEEP_MIN}")
        if not apply:
            return f"arn:aws:lambda:{REGION}:<account>:function:{FUNCTION_NAME}"
        for attempt in range(6):
            try:
                arn = lambdas.create_function(
                    FunctionName=FUNCTION_NAME,
                    Runtime="python3.12",
                    Role=role_arn,
                    Handler="lambda_function.lambda_handler",
                    Code={"ZipFile": code},
                    Timeout=60,
                    MemorySize=128,
                    Description="Daily: delete pre-release RDS snapshots older than 30 days (keeps newest 5)",
                    Environment={"Variables": ENVIRONMENT},
                    Tags={"project": "emerald", "purpose": "snapshot-retention"},
                )["FunctionArn"]
                break
            except lambdas.exceptions.InvalidParameterValueException:
                time.sleep(5 * (attempt + 1))  # role not assumable yet
        else:
            sys.exit("Lambda role was not ready; rerun the script.")
        lambdas.get_waiter("function_active_v2").wait(FunctionName=FUNCTION_NAME)
        return arn


def ensure_logs(apply: bool) -> None:
    group = f"/aws/lambda/{FUNCTION_NAME}"
    step(f"keep {group} logs for 30 days")
    if apply:
        try:
            logs.create_log_group(logGroupName=group)
        except logs.exceptions.ResourceAlreadyExistsException:
            pass
        logs.put_retention_policy(logGroupName=group, retentionInDays=30)


def ensure_schedule(apply: bool, function_arn: str, account: str) -> None:
    step(f"run daily via EventBridge rule {RULE_NAME} ({SCHEDULE})")
    if not apply:
        return
    rule_arn = events.put_rule(
        Name=RULE_NAME,
        ScheduleExpression=SCHEDULE,
        State="ENABLED",
        Description="Daily cleanup of old pre-release RDS snapshots",
    )["RuleArn"]
    try:
        lambdas.add_permission(
            FunctionName=FUNCTION_NAME,
            StatementId="eventbridge-daily",
            Action="lambda:InvokeFunction",
            Principal="events.amazonaws.com",
            SourceArn=rule_arn,
            SourceAccount=account,
        )
    except lambdas.exceptions.ResourceConflictException:
        pass  # permission already present
    events.put_targets(Rule=RULE_NAME, Targets=[{"Id": "snapshot-cleanup", "Arn": function_arn}])


def dry_run() -> None:
    response = lambdas.invoke(FunctionName=FUNCTION_NAME, Payload=json.dumps({"dry_run": True}).encode())
    print(response["Payload"].read().decode())


def main() -> None:
    if "--dry-run" in sys.argv:
        dry_run()
        return
    apply = "--apply" in sys.argv
    account = sts.get_caller_identity()["Account"]
    print("Applying:" if apply else "Plan (rerun with --apply to make these changes):")
    role_arn = ensure_role(apply, account)
    function_arn = ensure_function(apply, role_arn)
    ensure_logs(apply)
    ensure_schedule(apply, function_arn, account)


if __name__ == "__main__":
    main()
