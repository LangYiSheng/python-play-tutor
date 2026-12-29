from alembic import context
from sqlalchemy import create_engine, pool
from app.config import DATABASE_URL
from app.db import Base
from app import models, integration_models, course_exchange_models, deletion_models, platform_roles  # noqa: F401 -- register migration metadata
from app import creation  # noqa: F401 -- student work, reviews, views and practice ratings
from app.course_studio import models as course_studio_models  # noqa: F401 -- register course_studio tables
from app.authoring import models as authoring_models  # noqa: F401 -- teacher job queue
from app.material_blocks import models as material_block_models  # noqa: F401 -- register inline exercise tables
from app.market import models as market_models  # noqa: F401 -- register market tables
from app.narration import models as narration_models  # noqa: F401 -- register narration table

target_metadata = Base.metadata


def run_migrations_offline():
    context.configure(url=DATABASE_URL, target_metadata=target_metadata, literal_binds=True, dialect_opts={"paramstyle": "named"})
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online():
    engine = create_engine(DATABASE_URL, poolclass=pool.NullPool)
    with engine.connect() as connection:
        if connection.dialect.name == "sqlite":
            connection.exec_driver_sql("PRAGMA foreign_keys=ON")
            connection.commit()
        context.configure(connection=connection, target_metadata=target_metadata)
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
