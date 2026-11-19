"""Delete old pre-release RDS snapshots on a daily schedule.

Before each backend release a manual snapshot named ``<PREFIX><version>-<time>``
is taken (see AGENTS.md). This function keeps those recovery points for
``KEEP_DAYS`` days, always keeps the newest ``KEEP_MIN`` of them, and never
touches automated backups or snapshots with any other name.

Environment:
  DB_INSTANCE  RDS instance whose snapshots are managed (midas-postgres)
  PREFIX       only snapshots whose identifier starts with this are considered
  KEEP_DAYS    age in days before a snapshot may be deleted (default 30)
  KEEP_MIN     newest snapshots always kept regardless of age (default 5)
  DRY_RUN      "true" lists what would be deleted without deleting
"""

from __future__ import annotations

import logging
import os
from datetime import UTC, datetime, timedelta

# Its own logger, so loading this module never changes anyone else's log level.
logger = logging.getLogger("snapshot_cleanup")
logger.setLevel(logging.INFO)


def select_for_deletion(
    snapshots: list[dict],
    *,
    prefix: str,
    now: datetime,
    keep_days: int,
    keep_min: int,
) -> list[str]:
    """Identifiers of finished pre-release snapshots that are safe to delete."""
    candidates = [
        snapshot
        for snapshot in snapshots
        if snapshot.get("SnapshotType") == "manual"
        and snapshot.get("Status") == "available"
        and str(snapshot.get("DBSnapshotIdentifier", "")).startswith(prefix)
        and snapshot.get("SnapshotCreateTime") is not None
    ]
    newest_first = sorted(candidates, key=lambda item: item["SnapshotCreateTime"], reverse=True)
    cutoff = now - timedelta(days=keep_days)
    return [
        snapshot["DBSnapshotIdentifier"]
        for snapshot in newest_first[keep_min:]
        if snapshot["SnapshotCreateTime"] < cutoff
    ]


def lambda_handler(event, context, rds=None):  # noqa: ARG001 - Lambda signature
    import boto3

    rds = rds or boto3.client("rds")
    instance = os.environ["DB_INSTANCE"]
    prefix = os.environ["PREFIX"]
    keep_days = int(os.environ.get("KEEP_DAYS", "30"))
    keep_min = int(os.environ.get("KEEP_MIN", "5"))
    dry_run = os.environ.get("DRY_RUN", "false").lower() == "true" or bool((event or {}).get("dry_run"))
    if not prefix or keep_days < 7 or keep_min < 1:
        raise ValueError("Refusing to run with an empty prefix, under 7 days, or keeping no snapshots.")

    snapshots: list[dict] = []
    paginator = rds.get_paginator("describe_db_snapshots")
    for page in paginator.paginate(DBInstanceIdentifier=instance, SnapshotType="manual"):
        snapshots.extend(page["DBSnapshots"])

    doomed = select_for_deletion(
        snapshots, prefix=prefix, now=datetime.now(UTC), keep_days=keep_days, keep_min=keep_min
    )
    for identifier in doomed:
        if dry_run:
            logger.info("would_delete %s", identifier)
        else:
            rds.delete_db_snapshot(DBSnapshotIdentifier=identifier)
            logger.info("deleted %s", identifier)
    result = {
        "considered": sum(1 for s in snapshots if str(s.get("DBSnapshotIdentifier", "")).startswith(prefix)),
        "deleted" if not dry_run else "would_delete": doomed,
        "dry_run": dry_run,
    }
    logger.info("snapshot_cleanup %s", result)
    return result
