"""Builds the "changes since cursor" payload (docs/PLAN.md section 4, GET /api/sync)."""

from datetime import datetime
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from shoppy.models import (
    Category,
    Item,
    ItemImage,
    ListMember,
    NameCategoryMemory,
    ShoppingList,
    Store,
    User,
)
from shoppy.sync.seq import current_seq


def to_row(obj: Any) -> dict[str, Any]:
    row: dict[str, Any] = {}
    for col in obj.__table__.columns:
        v = getattr(obj, col.key)
        row[col.key] = v.isoformat().replace("+00:00", "Z") if isinstance(v, datetime) else v
    return row


def public_user(u: User) -> dict[str, Any]:
    return {
        "id": u.id,
        "username": u.username,
        "display_name": u.display_name,
        "avatar_color": u.avatar_color,
    }


async def build_sync(s: AsyncSession, user_id: str, since: int) -> dict[str, Any]:
    seq = await current_seq(s)

    my = (await s.scalars(select(ListMember).where(ListMember.user_id == user_id))).all()
    live_ids = {m.list_id for m in my if m.deleted_at is None}
    removed = [m.list_id for m in my if m.deleted_at is not None and m.seq > since]
    # Lists joined since the cursor: their older rows must be sent in full.
    joined = {m.list_id for m in my if m.deleted_at is None and m.seq > since}

    def changed(model):
        return model.list_id.in_(live_ids) & or_(model.seq > since, model.list_id.in_(joined))

    lists = (
        await s.scalars(
            select(ShoppingList).where(
                ShoppingList.id.in_(live_ids)
                & or_(ShoppingList.seq > since, ShoppingList.id.in_(joined))
            )
        )
    ).all()
    # A list owned elsewhere that was deleted shows up as a tombstone (deleted_at set).
    members = (
        await s.scalars(
            select(ListMember).where(
                ListMember.list_id.in_(live_ids)
                & or_(ListMember.seq > since, ListMember.list_id.in_(joined))
            )
        )
    ).all()
    items = (await s.scalars(select(Item).where(changed(Item)))).all()
    images = (await s.scalars(select(ItemImage).where(changed(ItemImage)))).all()
    categories = (
        await s.scalars(
            select(Category).where(
                (Category.list_id.is_(None) & (Category.seq > since)) | changed(Category)
            )
        )
    ).all()
    stores = (
        await s.scalars(
            select(Store).where((Store.list_id.is_(None) & (Store.seq > since)) | changed(Store))
        )
    ).all()
    memory = (
        await s.scalars(
            select(NameCategoryMemory).where(
                NameCategoryMemory.user_id == user_id, NameCategoryMemory.seq > since
            )
        )
    ).all()

    # Never send rows of a first-time joined list that were already tombstoned long ago.
    items = [i for i in items if i.deleted_at is None or i.list_id not in joined]
    images = [i for i in images if i.deleted_at is None or i.list_id not in joined]

    user_ids = {user_id}
    user_ids |= {m.user_id for m in members} | {m.added_by for m in members}
    user_ids |= {lst.owner_id for lst in lists}
    for i in items:
        user_ids |= {i.created_by, i.added_by, i.updated_by}
        if i.checked_by:
            user_ids.add(i.checked_by)
    user_ids |= {im.uploaded_by for im in images}
    users = (await s.scalars(select(User).where(User.id.in_(user_ids)))).all()

    return {
        "seq": seq,
        "lists": [to_row(x) for x in lists],
        "members": [to_row(x) for x in members],
        "items": [to_row(x) for x in items],
        "categories": [to_row(x) for x in categories],
        "stores": [to_row(x) for x in stores],
        "images": [to_row(x) for x in images],
        "users": [public_user(u) for u in users],
        "name_memory": [to_row(x) for x in memory],
        "removed_lists": removed,
    }
