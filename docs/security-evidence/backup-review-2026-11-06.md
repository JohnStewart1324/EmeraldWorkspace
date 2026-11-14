# Backup and recovery review — 2026-11-06

## Verified configuration

- Production database: Amazon RDS PostgreSQL `midas-postgres`.
- Status: available.
- Storage encryption: enabled.
- Public access: disabled.
- Multi-AZ: enabled.
- Deletion protection: enabled.
- Automated backups: enabled.
- Current retention: **1 day**.
- Private S3 import storage: versioning enabled and server-side encryption enabled.

## Open recovery risk

AWS rejected an attempted increase to 7-day RDS retention because this project is
subject to a Free Tier restriction. A longer retention period may require an AWS
plan or billing change. A production restore rehearsal has not been performed;
performing one requires an isolated restored database and may incur AWS charges.

## Owner decision

John Stewart accepted the current 1-day RDS automated-backup retention and the
associated untested-restore risk for the current review period. No paid plan
change or isolated restore test is authorized by this decision. The risk remains
tracked and will be reconsidered during the next policy review.

**Decision date:** 2026-11-06
