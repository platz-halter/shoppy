"""Applies client mutations. Rules are specified in docs/PLAN.md section 4.

Each op runs in its own transaction, under the process-wide write lock, and is idempotent
on `op_id`. Conflicts are settled per field, last write wins in server arrival order.
"""

import re
import unicodedata
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from shoppy import schemas as sc
from shoppy.db import Database
from shoppy.models import (
    Category,
    Event,
    Item,
    ListMember,
    NameCategoryMemory,
    ProcessedOp,
    ShoppingList,
    Store,
    User,
    utcnow,
)
from shoppy.sync.seq import current_seq, next_seq

_UMLAUTS = str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue"})
_ITEM_FIELDS = ("name", "quantity", "brand", "store_id", "note", "category_id")
_OVERRIDE_KEYS = ("quantity", "brand", "store_id", "note")


def normalize_name(name: str) -> str:
    """Matching key: case-insensitive, umlauts folded (Käse == kaese), whitespace collapsed."""
    s = unicodedata.normalize("NFC", name).casefold().translate(_UMLAUTS)
    s = "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", s).strip()


class OpRejected(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass
class Ctx:
    s: AsyncSession
    user: User
    _seq: int | None = None
    affected_lists: set[str] = field(default_factory=set)

    async def seq(self) -> int:
        if self._seq is None:
            self._seq = await next_seq(self.s)
        return self._seq

    def event(
        self, list_id: str, item_id: str | None, type_: str, payload: dict | None = None
    ) -> None:
        self.s.add(
            Event(
                list_id=list_id, item_id=item_id, user_id=self.user.id, type=type_, payload=payload
            )
        )


# ---------- helpers ----------


async def _live_list(ctx: Ctx, list_id: str) -> ShoppingList:
    lst = await ctx.s.get(ShoppingList, list_id)
    if lst is None or lst.deleted_at is not None:
        raise OpRejected("not_found")
    return lst


async def _require_member(ctx: Ctx, list_id: str, *, owner: bool = False) -> ShoppingList:
    lst = await _live_list(ctx, list_id)
    m = await ctx.s.get(ListMember, (list_id, ctx.user.id))
    if m is None or m.deleted_at is not None:
        raise OpRejected("forbidden")
    if owner and m.role != "owner":
        raise OpRejected("forbidden")
    ctx.affected_lists.add(list_id)
    return lst


async def _live_item(ctx: Ctx, item_id: str) -> Item:
    item = await ctx.s.get(Item, item_id)
    if item is None or item.deleted_at is not None:
        raise OpRejected("not_found")
    await _require_member(ctx, item.list_id)
    return item


async def _check_refs(ctx: Ctx, list_id: str, store_id: str | None, category_id: str | None):
    if store_id is not None:
        st = await ctx.s.get(Store, store_id)
        if st is None or st.deleted_at is not None or st.list_id not in (None, list_id):
            raise OpRejected("invalid_reference")
    if category_id is not None:
        cat = await ctx.s.get(Category, category_id)
        if cat is None or cat.deleted_at is not None or cat.list_id not in (None, list_id):
            raise OpRejected("invalid_reference")


async def _remember_category(ctx: Ctx, name_norm: str, category_id: str | None) -> None:
    if category_id is None:
        return
    mem = await ctx.s.get(NameCategoryMemory, (ctx.user.id, name_norm))
    if mem is not None and mem.category_id == category_id:
        return
    seq = await ctx.seq()
    if mem is None:
        ctx.s.add(
            NameCategoryMemory(
                user_id=ctx.user.id, name_norm=name_norm, category_id=category_id, seq=seq
            )
        )
    else:
        mem.category_id, mem.updated_at, mem.seq = category_id, utcnow(), seq


async def _touch(ctx: Ctx, item: Item) -> None:
    item.updated_by, item.updated_at, item.seq = ctx.user.id, utcnow(), await ctx.seq()


async def _readd(ctx: Ctx, item: Item) -> None:
    item.status = "open"
    item.added_by, item.added_at = ctx.user.id, utcnow()
    item.checked_by = item.checked_at = None
    item.override = None
    await _touch(ctx, item)


# ---------- list ops ----------


async def list_create(ctx: Ctx, op: sc.ListCreate):
    existing = await ctx.s.get(ShoppingList, op.list.id)
    if existing is not None:
        if existing.owner_id != ctx.user.id:
            raise OpRejected("forbidden")
        return None  # same client creating again: no-op
    seq = await ctx.seq()
    ctx.s.add(
        ShoppingList(
            id=op.list.id, name=op.list.name, icon=op.list.icon, color=op.list.color,
            owner_id=ctx.user.id, seq=seq,
        )
    )  # fmt: skip
    await ctx.s.flush()  # list row must exist before the membership FK
    ctx.s.add(
        ListMember(list_id=op.list.id, user_id=ctx.user.id, role="owner",
                   added_by=ctx.user.id, seq=seq)
    )  # fmt: skip
    ctx.affected_lists.add(op.list.id)
    ctx.event(op.list.id, None, "list_created", {"name": op.list.name})


async def list_update(ctx: Ctx, op: sc.ListUpdate):
    lst = await _require_member(ctx, op.list_id, owner=True)
    named = op.fields.model_fields_set
    if "name" in named and op.fields.name is None:
        raise OpRejected("invalid")
    for f in named:
        setattr(lst, f, getattr(op.fields, f))
    lst.updated_at, lst.seq = utcnow(), await ctx.seq()
    ctx.event(lst.id, None, "list_edited", op.fields.model_dump(exclude_unset=True))


async def list_delete(ctx: Ctx, op: sc.ListDelete):
    lst = await _require_member(ctx, op.list_id, owner=True)
    lst.deleted_at = lst.updated_at = utcnow()
    lst.seq = await ctx.seq()
    ctx.event(lst.id, None, "list_deleted")


# ---------- item ops ----------


async def item_create(ctx: Ctx, op: sc.ItemCreate):
    i = op.item
    await _require_member(ctx, i.list_id)
    norm = normalize_name(i.name)
    if not norm:
        raise OpRejected("invalid")

    same_id = await ctx.s.get(Item, i.id)
    if same_id is not None:
        if same_id.list_id != i.list_id:
            raise OpRejected("forbidden")
        return None  # already created (retry under a new op_id)

    await _check_refs(ctx, i.list_id, i.store_id, i.category_id)

    dup = await ctx.s.scalar(
        select(Item).where(
            Item.list_id == i.list_id, Item.name_norm == norm, Item.deleted_at.is_(None)
        )
    )
    if dup is not None:
        # Same product added concurrently on another device: merge instead of duplicating.
        if dup.status == "checked":
            await _readd(ctx, dup)
            ctx.event(i.list_id, dup.id, "readded", {"name": dup.name})
        return {"alias": {i.id: dup.id}}

    seq = await ctx.seq()
    now = utcnow()
    ctx.s.add(
        Item(
            id=i.id, list_id=i.list_id, name=i.name.strip(), name_norm=norm,
            quantity=i.quantity, brand=i.brand, store_id=i.store_id, note=i.note,
            category_id=i.category_id, status="open",
            created_by=ctx.user.id, created_at=now, added_by=ctx.user.id, added_at=now,
            updated_by=ctx.user.id, updated_at=now, seq=seq,
        )
    )  # fmt: skip
    await _remember_category(ctx, norm, i.category_id)
    ctx.event(i.list_id, i.id, "added", {"name": i.name})


async def item_update(ctx: Ctx, op: sc.ItemUpdate):
    item = await _live_item(ctx, op.item_id)
    named = op.fields.model_fields_set
    if not named:
        return None
    if "name" in named and op.fields.name is None:
        raise OpRejected("invalid")
    await _check_refs(
        ctx, item.list_id,
        op.fields.store_id if "store_id" in named else None,
        op.fields.category_id if "category_id" in named else None,
    )  # fmt: skip
    changes: dict[str, Any] = {}
    for f in _ITEM_FIELDS:
        if f in named:
            value = getattr(op.fields, f)
            if f == "name":
                value = value.strip()
                norm = normalize_name(value)
                clash = await ctx.s.scalar(
                    select(Item.id).where(
                        Item.list_id == item.list_id, Item.name_norm == norm,
                        Item.deleted_at.is_(None), Item.id != item.id,
                    )
                )  # fmt: skip
                if not norm or clash is not None:
                    raise OpRejected("name_exists" if clash else "invalid")
                item.name_norm = norm
            setattr(item, f, value)
            changes[f] = value
    await _touch(ctx, item)
    if "category_id" in named:
        await _remember_category(ctx, item.name_norm, item.category_id)
    ctx.event(item.list_id, item.id, "edited", changes)


async def item_override(ctx: Ctx, op: sc.ItemOverride):
    item = await _live_item(ctx, op.item_id)
    if op.override is None:
        if item.override is None:
            return None
        item.override = None
        ctx.event(item.list_id, item.id, "override_cleared")
    else:
        named = op.override.model_fields_set
        new = {k: getattr(op.override, k) for k in _OVERRIDE_KEYS if k in named}
        await _check_refs(ctx, item.list_id, new.get("store_id"), None)
        item.override = new or None
        ctx.event(item.list_id, item.id, "override_set", new)
    await _touch(ctx, item)


async def item_check(ctx: Ctx, op: sc.ItemCheck):
    item = await _live_item(ctx, op.item_id)
    if item.status == "checked":
        return None
    ctx.event(item.list_id, item.id, "checked", {"override": item.override})
    item.status = "checked"
    item.checked_by, item.checked_at = ctx.user.id, utcnow()
    item.override = None  # one-time overrides end with the purchase
    await _touch(ctx, item)


async def item_uncheck(ctx: Ctx, op: sc.ItemUncheck):
    item = await _live_item(ctx, op.item_id)
    if item.status == "open":
        return None
    # Undo of a check: restore the override that was in effect when it was checked.
    last = await ctx.s.scalar(
        select(Event)
        .where(Event.item_id == item.id, Event.type == "checked")
        .order_by(Event.created_at.desc())
        .limit(1)
    )
    item.status = "open"
    item.checked_by = item.checked_at = None
    item.override = (last.payload or {}).get("override") if last else None
    await _touch(ctx, item)
    ctx.event(item.list_id, item.id, "unchecked")


async def item_readd(ctx: Ctx, op: sc.ItemReadd):
    item = await _live_item(ctx, op.item_id)
    if item.status == "open":
        return None
    await _readd(ctx, item)
    ctx.event(item.list_id, item.id, "readded", {"name": item.name})


async def item_delete(ctx: Ctx, op: sc.ItemDelete):
    item = await ctx.s.get(Item, op.item_id)
    if item is None:
        raise OpRejected("not_found")
    await _require_member(ctx, item.list_id)
    if item.deleted_at is not None:
        return None
    item.deleted_at = utcnow()
    await _touch(ctx, item)
    ctx.event(item.list_id, item.id, "deleted", {"name": item.name})


# ---------- category / store ops (list-scoped only; global defaults are read-only) ----------


async def _upsert_scoped(ctx: Ctx, model, data: dict[str, Any], what: str):
    await _require_member(ctx, data["list_id"])
    row = await ctx.s.get(model, data["id"])
    if row is not None and row.list_id != data["list_id"]:
        raise OpRejected("forbidden")
    seq = await ctx.seq()
    if row is None:
        ctx.s.add(model(**data, seq=seq))
    else:
        for k, v in data.items():
            setattr(row, k, v)
        row.deleted_at, row.updated_at, row.seq = None, utcnow(), seq
    ctx.event(data["list_id"], None, f"{what}_saved", {"name": data.get("name") or data["name_de"]})


async def _delete_scoped(ctx: Ctx, model, row_id: str, what: str):
    row = await ctx.s.get(model, row_id)
    if row is None or row.list_id is None:
        raise OpRejected("not_found" if row is None else "forbidden")
    await _require_member(ctx, row.list_id)
    if row.deleted_at is not None:
        return None
    row.deleted_at = row.updated_at = utcnow()
    row.seq = await ctx.seq()
    ctx.event(row.list_id, None, f"{what}_deleted")


async def category_upsert(ctx: Ctx, op: sc.CategoryUpsert):
    return await _upsert_scoped(ctx, Category, op.category.model_dump(), "category")


async def category_delete(ctx: Ctx, op: sc.CategoryDelete):
    return await _delete_scoped(ctx, Category, op.category_id, "category")


async def store_upsert(ctx: Ctx, op: sc.StoreUpsert):
    return await _upsert_scoped(ctx, Store, op.store.model_dump(), "store")


async def store_delete(ctx: Ctx, op: sc.StoreDelete):
    return await _delete_scoped(ctx, Store, op.store_id, "store")


HANDLERS = {
    "list.create": list_create,
    "list.update": list_update,
    "list.delete": list_delete,
    "item.create": item_create,
    "item.update": item_update,
    "item.override": item_override,
    "item.check": item_check,
    "item.uncheck": item_uncheck,
    "item.readd": item_readd,
    "item.delete": item_delete,
    "category.upsert": category_upsert,
    "category.delete": category_delete,
    "store.upsert": store_upsert,
    "store.delete": store_delete,
}


async def apply_ops(
    db: Database, user: User, ops: list[sc.Op]
) -> tuple[list[sc.OpResult], set[str], int]:
    """Apply ops in order. Returns (results, affected list ids, current seq)."""
    results: list[sc.OpResult] = []
    affected: set[str] = set()
    async with db.write_lock:
        for op in ops:
            try:
                async with db.sessionmaker() as s, s.begin():
                    if await s.get(ProcessedOp, op.op_id) is not None:
                        results.append(sc.OpResult(op_id=op.op_id, status="duplicate"))
                        continue
                    ctx = Ctx(s, user)
                    extra = await HANDLERS[op.type](ctx, op) or {}
                    s.add(ProcessedOp(op_id=op.op_id, user_id=user.id, result_seq=ctx._seq or 0))
                    affected |= ctx.affected_lists
                results.append(sc.OpResult(op_id=op.op_id, status="applied", **extra))
            except OpRejected as e:
                results.append(sc.OpResult(op_id=op.op_id, status="rejected", error=e.code))
            except IntegrityError:
                results.append(sc.OpResult(op_id=op.op_id, status="rejected", error="conflict"))
        async with db.sessionmaker() as s:
            seq = await current_seq(s)
    return results, affected, seq
