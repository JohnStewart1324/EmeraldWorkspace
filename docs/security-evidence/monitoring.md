# Monitoring and alert ownership

## Application

- Request access records are emitted as redacted structured application logs.
- Every response includes a correlation `X-Request-ID`.
- `/health` verifies process health; `/ready` verifies required database and
  configured storage dependencies.
- Owner: Engineering
- Response expectation: investigate elevated 5xx, authentication failures, or
  readiness failures promptly during an active release; review trends quarterly.

## AWS

Record the current CloudWatch log group, EB environment health, RDS health/backup
status, and alert names here after the quarterly review. Do not paste credentials
or sensitive financial data into this file.

| Signal | Alert | Owner | Response target | Last verified |
| --- | --- | --- | --- | --- |
| EB environment health | Elastic Beanstalk health and deployment verification | John Stewart | Same business day during releases | 2026-11-06 |
| Application 5xx/request failures | Redacted application logs and gateway checks | John Stewart | Same business day during releases | 2026-11-06 |
| RDS backup failure | RDS backup configuration review | John Stewart | Next business day | 2026-11-06 |
| Sign-in and account email delivery (Resend) | CloudWatch alarm `midas-cognito-email-sender-errors` (Lambda errors, including Resend quota refusals) | John Stewart | Same day: without it nobody can sign in on a new device or sign up | 2026-12-11 |

## Known open risk

RDS automated backup retention is currently 1 day. A 7-day setting was attempted
and rejected by the AWS Free Tier restriction. The policy owner must decide whether
to upgrade the project or accept the shorter recovery window and record that
decision in the next access/risk review.
