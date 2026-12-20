from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from shoppy.models import Meta


async def next_seq(s: AsyncSession) -> int:
    """Increment and return the global change counter. Caller must hold the write lock."""
    await s.execute(update(Meta).where(Meta.key == "sync_seq").values(value=Meta.value + 1))
    return (await s.execute(select(Meta.value).where(Meta.key == "sync_seq"))).scalar_one()


async def current_seq(s: AsyncSession) -> int:
    return (await s.execute(select(Meta.value).where(Meta.key == "sync_seq"))).scalar_one()
