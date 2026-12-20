from pathlib import Path

from alembic.config import Config

from alembic import command


def run_migrations(database_url: str) -> None:
    """Upgrade the database to head. Blocking: call via asyncio.to_thread from async code."""
    cfg = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    cfg.set_main_option("sqlalchemy.url", database_url)
    command.upgrade(cfg, "head")
