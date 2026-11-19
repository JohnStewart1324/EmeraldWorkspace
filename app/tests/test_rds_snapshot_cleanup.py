"""Old pre-release snapshots are pruned without ever touching anything else."""

import importlib.util
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

SOURCE = Path(__file__).resolve().parents[2] / "infra" / "rds-snapshot-cleanup" / "lambda_function.py"
PREFIX = "midas-postgres-pre-"
NOW = datetime(2026, 12, 31, tzinfo=UTC)


def load():
    spec = importlib.util.spec_from_file_location("snapshot_cleanup", SOURCE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def snap(name, days_old, kind="manual", status="available"):
    return {
        "DBSnapshotIdentifier": name,
        "SnapshotCreateTime": NOW - timedelta(days=days_old),
        "SnapshotType": kind,
        "Status": status,
    }


def test_only_old_pre_release_snapshots_beyond_the_newest_five_are_selected():
    snapshots = [snap(f"{PREFIX}v{i}", days_old=i * 10) for i in range(9)]  # 0..80 days old
    snapshots += [
        snap("rds:midas-postgres-2026-01-01", 90, kind="automated"),  # automated backup
        snap("before-big-migration", 90),  # someone's hand-named snapshot
        snap(f"{PREFIX}in-progress", 90, status="creating"),
    ]
    chosen = load().select_for_deletion(snapshots, prefix=PREFIX, now=NOW, keep_days=30, keep_min=5)
    # Newest five (0-40 days) are kept; of the rest, all are older than 30 days.
    assert chosen == [f"{PREFIX}v5", f"{PREFIX}v6", f"{PREFIX}v7", f"{PREFIX}v8"]


def test_the_newest_five_survive_even_when_everything_is_old():
    snapshots = [snap(f"{PREFIX}v{i}", days_old=100 + i) for i in range(6)]
    chosen = load().select_for_deletion(snapshots, prefix=PREFIX, now=NOW, keep_days=30, keep_min=5)
    assert chosen == [f"{PREFIX}v5"]


def test_recent_snapshots_are_never_selected():
    snapshots = [snap(f"{PREFIX}v{i}", days_old=i) for i in range(20)]
    assert load().select_for_deletion(snapshots, prefix=PREFIX, now=NOW, keep_days=30, keep_min=5) == []


class FakeRds:
    def __init__(self, snapshots):
        self.snapshots = snapshots
        self.deleted = []

    def get_paginator(self, _name):
        rds = self

        class Paginator:
            def paginate(self, **_kwargs):
                yield {"DBSnapshots": rds.snapshots}

        return Paginator()

    def delete_db_snapshot(self, DBSnapshotIdentifier):  # noqa: N803 - boto3 name
        self.deleted.append(DBSnapshotIdentifier)


def test_dry_run_deletes_nothing_and_real_run_deletes_the_selection(monkeypatch):
    module = load()
    old = [{**snap(f"{PREFIX}v{i}", 0), "SnapshotCreateTime": datetime.now(UTC) - timedelta(days=60 + i)} for i in range(7)]
    monkeypatch.setenv("DB_INSTANCE", "midas-postgres")
    monkeypatch.setenv("PREFIX", PREFIX)
    monkeypatch.setenv("DRY_RUN", "true")
    rds = FakeRds(old)
    result = module.lambda_handler({}, None, rds=rds)
    assert rds.deleted == [] and result["would_delete"] == [f"{PREFIX}v5", f"{PREFIX}v6"]

    monkeypatch.setenv("DRY_RUN", "false")
    result = module.lambda_handler({}, None, rds=rds)
    assert rds.deleted == [f"{PREFIX}v5", f"{PREFIX}v6"]
    # A one-off dry run can also be requested in the event.
    rds.deleted.clear()
    module.lambda_handler({"dry_run": True}, None, rds=rds)
    assert rds.deleted == []


@pytest.mark.parametrize("env", [{"PREFIX": ""}, {"KEEP_DAYS": "1"}, {"KEEP_MIN": "0"}])
def test_unsafe_settings_are_refused(monkeypatch, env):
    module = load()
    monkeypatch.setenv("DB_INSTANCE", "midas-postgres")
    monkeypatch.setenv("PREFIX", PREFIX)
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    with pytest.raises(ValueError):
        module.lambda_handler({}, None, rds=FakeRds([]))
