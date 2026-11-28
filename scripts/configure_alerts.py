"""Send CloudWatch alarm notifications to the operator by email (us-east-2).

Creates the SNS topic ``midas-alerts`` with an email subscription, attaches it
(alarm and recovery) to the existing alarms, and adds error alarms for the
Lambda functions sign-up and backups depend on. Existing alarm definitions are
re-written unchanged apart from their notification actions.

The subscription must be confirmed from the email AWS sends.

Usage (needs exported AWS credentials):
  python scripts/configure_alerts.py           # show the plan
  python scripts/configure_alerts.py --apply   # make the changes
"""

from __future__ import annotations

import sys

import boto3

REGION = "us-east-2"
TOPIC = "midas-alerts"
EMAIL = "emeraldworkspacehelp@gmail.com"
EXISTING = ["midas-api-gateway-5xx", "midas-rds-high-cpu", "midas-rds-low-storage"]
LAMBDA_ALARMS = {
    "midas-cognito-google-link-errors": "midas-cognito-google-link",
    # Every sign-up and password-reset email goes through this one.
    "midas-cognito-email-sender-errors": "midas-cognito-email-sender",
    "midas-rds-snapshot-cleanup-errors": "midas-rds-snapshot-cleanup",
}
# Fields of describe_alarms output that put_metric_alarm accepts.
PUT_FIELDS = [
    "AlarmName", "AlarmDescription", "ActionsEnabled", "InsufficientDataActions", "MetricName", "Namespace",
    "Statistic", "ExtendedStatistic", "Dimensions", "Period", "Unit", "EvaluationPeriods", "DatapointsToAlarm",
    "Threshold", "ComparisonOperator", "TreatMissingData", "EvaluateLowSampleCountPercentile", "Metrics",
    "ThresholdMetricId",
]

session = boto3.session.Session(region_name=REGION)
sns = session.client("sns")
cloudwatch = session.client("cloudwatch")


def main() -> None:
    apply = "--apply" in sys.argv
    print("Applying:" if apply else "Plan (rerun with --apply):")
    print(f"- SNS topic {TOPIC} with email subscription to {EMAIL} (must be confirmed)")
    topic_arn = None
    if apply:
        topic_arn = sns.create_topic(Name=TOPIC, Tags=[{"Key": "project", "Value": "emerald"}])["TopicArn"]
        subscribed = any(
            sub["Endpoint"] == EMAIL
            for sub in sns.list_subscriptions_by_topic(TopicArn=topic_arn)["Subscriptions"]
        )
        if not subscribed:
            sns.subscribe(TopicArn=topic_arn, Protocol="email", Endpoint=EMAIL)

    alarms = {a["AlarmName"]: a for a in cloudwatch.describe_alarms(AlarmNames=EXISTING)["MetricAlarms"]}
    for name in EXISTING:
        if name not in alarms:
            print(f"- skip {name}: not found")
            continue
        print(f"- notify on {name} (alarm and recovery)")
        if apply:
            definition = {key: alarms[name][key] for key in PUT_FIELDS if key in alarms[name]}
            cloudwatch.put_metric_alarm(**definition, AlarmActions=[topic_arn], OKActions=[topic_arn])

    # Email reputation: AWS reviews accounts above 5% bounces or 0.1% complaints.
    for alarm, metric, threshold in (
        ("midas-ses-bounce-rate", "Reputation.BounceRate", 0.04),
        ("midas-ses-complaint-rate", "Reputation.ComplaintRate", 0.0008),
    ):
        print(f"- alarm {alarm}: SES {metric} at or above {threshold:.2%}")
        if apply:
            cloudwatch.put_metric_alarm(
                AlarmName=alarm,
                AlarmDescription=f"SES {metric} is close to the level where AWS reviews the account",
                Namespace="AWS/SES",
                MetricName=metric,
                Statistic="Average",
                Period=3600,
                EvaluationPeriods=1,
                Threshold=threshold,
                ComparisonOperator="GreaterThanOrEqualToThreshold",
                TreatMissingData="notBreaching",
                AlarmActions=[topic_arn],
                OKActions=[topic_arn],
            )

    for alarm, function in LAMBDA_ALARMS.items():
        print(f"- alarm {alarm}: any error in Lambda {function} within 5 minutes")
        if apply:
            cloudwatch.put_metric_alarm(
                AlarmName=alarm,
                AlarmDescription=f"Errors in {function}",
                Namespace="AWS/Lambda",
                MetricName="Errors",
                Dimensions=[{"Name": "FunctionName", "Value": function}],
                Statistic="Sum",
                Period=300,
                EvaluationPeriods=1,
                Threshold=1,
                ComparisonOperator="GreaterThanOrEqualToThreshold",
                TreatMissingData="notBreaching",
                AlarmActions=[topic_arn],
                OKActions=[topic_arn],
            )


if __name__ == "__main__":
    main()
