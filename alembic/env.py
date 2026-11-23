from logging.config import fileConfig

from alembic import context
from sqlalchemy import engine_from_config, pool

from app.core.config import get_settings
from app.infrastructure.database import Base
from app.infrastructure import models  # noqa: F401

config = context.config
settings = get_settings()
# Alembic's ConfigParser uses ``%`` for interpolation; encoded database
# passwords commonly contain percent escapes, so protect them before setting
# the URL in the in-memory configuration.
config.set_main_option(
    "sqlalchemy.url", settings.resolved_database_url.replace("%", "%%")
)

if config.config_file_name is not None:
    # Keep the application's own loggers working: by default fileConfig
    # disables every logger that already exists, which silenced all of
    # Emerald's server logs once migrations ran at startup.
    fileConfig(config.config_file_name, disable_existing_loggers=False)

target_metadata = Base.metadata


def run_migrations_offline() -> None:
    context.configure(
        url=settings.resolved_database_url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )

    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )

    with connectable.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata)

        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
