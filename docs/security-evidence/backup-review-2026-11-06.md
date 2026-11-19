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

## Update 2026-11-18

Multi-AZ was disabled to roughly halve database cost before launch (owner decision).
A snapshot (`midas-postgres-pre-single-az-202611181839`) was taken first; encryption,
private networking, deletion protection, and automated backups are unchanged. Accepted
risk: no automatic failover, so a hardware failure or maintenance event may cause
downtime until RDS recovers the instance. Re-enable Multi-AZ when that risk is no longer
acceptable.
