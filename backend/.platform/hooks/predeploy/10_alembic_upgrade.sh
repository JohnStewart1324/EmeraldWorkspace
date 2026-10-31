#!/usr/bin/env bash
set -euo pipefail

cd /var/app/staging
python_bin="$(for candidate in /var/app/venv/*/bin/python* /var/app/venv/bin/python*; do
    if [ -x \"$candidate\" ]; then
        printf '%s\\n' \"$candidate\"
    fi
done | sort | tail -n 1)"
if [ -z "$python_bin" ]; then
    echo "Elastic Beanstalk Python virtualenv is not available during predeploy; migration will be retried on the next deployment." >&2
    exit 0
fi

"$python_bin" - <<'PY'
from alembic import command
from alembic.config import Config
from sqlalchemy import inspect

from app.infrastructure.database import engine

config = Config("alembic.ini")
tables = set(inspect(engine).get_table_names())
if "alembic_version" not in tables and "accounts" in tables:
    # The first RDS deployment created an empty schema before migrations were added.
    # Baseline that known-empty schema once; all subsequent changes use migrations.
    command.stamp(config, "head")
else:
    command.upgrade(config, "head")
PY
