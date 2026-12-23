"""Members, invites, user search and the history feed (docs/PLAN.md phase 5).

These are plain REST endpoints rather than sync ops: they are online-only actions with
server-side authorization. They write through the same write lock and seq counter, and
wake the WebSocket broadcaster so every member sees the change at once.
"""

import secrets
from datetime import timedelta
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from shoppy.auth.deps import current_user
from shoppy.models import Event, Invite, Item, ListMember, ShoppingList, User, utcnow
from shoppy.sync.changes import public_user, to_row
from shoppy.sync.seq import next_seq

router = APIRouter()


def _err(status: int, code: str) -> HTTPException:
    return HTTPException(status_code=status, detail=code)


async def _membership(s: AsyncSession, list_id: str, user_id: str) -> ListMember | None:
    m = await s.get(ListMember, (list_id, user_id))
    return m if m is not None and m.deleted_at is None else None


async def _live_list(s: AsyncSession, list_id: str) -> ShoppingList:
    lst = await s.get(ShoppingList, list_id)
    if lst is None or lst.deleted_at is not None:
        raise _err(404, "not_found")
    return lst


async def _require(s: AsyncSession, list_id: str, user: User, *, owner: bool) -> ShoppingList:
    """404 for strangers (do not reveal that the list exists), 403 for non-owners."""
    lst = await _live_list(s, list_id)
    m = await _membership(s, list_id, user.id)
    if m is None:
        raise _err(404, "not_found")
    if owner and m.role != "owner":
        raise _err(403, "forbidden")
    return lst


async def _add_member(s: AsyncSession, list_id: str, user_id: str, added_by: str) -> bool:
    """Add (or revive) a member as editor. Returns False when already a member."""
    existing = await s.get(ListMember, (list_id, user_id))
    seq = await next_seq(s)
    if existing is not None:
        if existing.deleted_at is None:
            return False
        existing.deleted_at, existing.role, existing.added_by = None, "editor", added_by
        existing.added_at, existing.seq = utcnow(), seq
    else:
        s.add(
            ListMember(list_id=list_id, user_id=user_id, role="editor", added_by=added_by, seq=seq)
        )
    s.add(
        Event(list_id=list_id, user_id=added_by, type="member_joined", payload={"user_id": user_id})
    )
    return True


# ---------- users ----------


@router.get("/users")
async def search_users(request: Request, q: str = "", user: User = Depends(current_user)):
    """Known users (those who have logged in at least once) matching the query."""
    q = q.strip()
    if not q:
        return []
    like = f"%{q.replace('%', '').replace('_', '')}%"
    async with request.app.state.db.sessionmaker() as s:
        rows = await s.scalars(
            select(User)
            .where(
                User.id != user.id,
                User.last_login_at.is_not(None),
                or_(User.display_name.ilike(like), User.username.ilike(like)),
            )
            .order_by(User.display_name)
            .limit(10)
        )
        return [public_user(u) for u in rows]


# ---------- members ----------


class AddMember(BaseModel):
    model_config = ConfigDict(extra="forbid")
    user_id: str


class RolePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: Literal["owner", "editor"]


async def _owner_count(s: AsyncSession, list_id: str) -> int:
    return (
        await s.scalar(
            select(func.count())
            .select_from(ListMember)
            .where(
                ListMember.list_id == list_id,
                ListMember.role == "owner",
                ListMember.deleted_at.is_(None),
            )
        )
    ) or 0


@router.post("/lists/{list_id}/members", status_code=201)
async def add_member(
    list_id: str, body: AddMember, request: Request, user: User = Depends(current_user)
) -> dict:
    db = request.app.state.db
    async with db.write_lock, db.sessionmaker() as s, s.begin():
        await _require(s, list_id, user, owner=True)
        target = await s.get(User, body.user_id)
        if target is None or target.last_login_at is None:
            raise _err(404, "user_not_found")
        await _add_member(s, list_id, target.id, user.id)
    request.app.state.broadcaster.notify()
    return {"ok": True}


@router.patch("/lists/{list_id}/members/{user_id}")
async def change_role(
    list_id: str,
    user_id: str,
    body: RolePatch,
    request: Request,
    user: User = Depends(current_user),
) -> dict:
    db = request.app.state.db
    async with db.write_lock, db.sessionmaker() as s, s.begin():
        await _require(s, list_id, user, owner=True)
        m = await _membership(s, list_id, user_id)
        if m is None:
            raise _err(404, "not_found")
        if m.role == "owner" and body.role != "owner" and await _owner_count(s, list_id) <= 1:
            raise _err(409, "last_owner")
        if m.role != body.role:
            m.role, m.seq = body.role, await next_seq(s)
            s.add(
                Event(
                    list_id=list_id,
                    user_id=user.id,
                    type="member_role",
                    payload={"user_id": user_id, "role": body.role},
                )
            )
    request.app.state.broadcaster.notify()
    return {"ok": True}


@router.delete("/lists/{list_id}/members/{user_id}")
async def remove_member(
    list_id: str, user_id: str, request: Request, user: User = Depends(current_user)
) -> dict:
    """Owners remove anyone; any member may remove themselves (leave)."""
    db = request.app.state.db
    async with db.write_lock, db.sessionmaker() as s, s.begin():
        await _require(s, list_id, user, owner=user_id != user.id)
        m = await _membership(s, list_id, user_id)
        if m is None:
            raise _err(404, "not_found")
        if m.role == "owner" and await _owner_count(s, list_id) <= 1:
            raise _err(409, "last_owner")
        m.deleted_at, m.seq = utcnow(), await next_seq(s)
        s.add(
            Event(
                list_id=list_id,
                user_id=user.id,
                type="member_left" if user_id == user.id else "member_removed",
                payload={"user_id": user_id},
            )
        )
    request.app.state.broadcaster.notify()
    return {"ok": True}


# ---------- invites ----------


class InviteCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    max_uses: int = Field(default=1, ge=1, le=100)
    expires_days: int = Field(default=7, ge=1, le=90)


def _invite_row(i: Invite) -> dict[str, Any]:
    row = to_row(i)
    row.pop("revoked_at", None)
    return row


def _usable(i: Invite) -> bool:
    return i.revoked_at is None and i.uses < i.max_uses and i.expires_at > utcnow()


@router.post("/lists/{list_id}/invites", status_code=201)
async def create_invite(
    list_id: str, body: InviteCreate, request: Request, user: User = Depends(current_user)
) -> dict:
    db = request.app.state.db
    async with db.write_lock, db.sessionmaker() as s, s.begin():
        await _require(s, list_id, user, owner=True)
        inv = Invite(
            list_id=list_id,
            token=secrets.token_urlsafe(24),
            created_by=user.id,
            expires_at=utcnow() + timedelta(days=body.expires_days),
            max_uses=body.max_uses,
        )
        s.add(inv)
        await s.flush()
        return _invite_row(inv)


@router.get("/lists/{list_id}/invites")
async def list_invites(
    list_id: str, request: Request, user: User = Depends(current_user)
) -> list[dict]:
    async with request.app.state.db.sessionmaker() as s:
        await _require(s, list_id, user, owner=True)
        rows = await s.scalars(
            select(Invite).where(Invite.list_id == list_id).order_by(Invite.created_at.desc())
        )
        return [_invite_row(i) for i in rows if _usable(i)]


@router.delete("/lists/{list_id}/invites/{invite_id}")
async def revoke_invite(
    list_id: str, invite_id: str, request: Request, user: User = Depends(current_user)
) -> dict:
    db = request.app.state.db
    async with db.write_lock, db.sessionmaker() as s, s.begin():
        await _require(s, list_id, user, owner=True)
        inv = await s.get(Invite, invite_id)
        if inv is None or inv.list_id != list_id:
            raise _err(404, "not_found")
        inv.revoked_at = inv.revoked_at or utcnow()
    return {"ok": True}


async def _invite_by_token(s: AsyncSession, token: str) -> Invite:
    inv = await s.scalar(select(Invite).where(Invite.token == token))
    # One error for unknown, expired, revoked and used-up: do not help token guessing.
    if inv is None or not _usable(inv):
        raise _err(404, "invite_invalid")
    lst = await s.get(ShoppingList, inv.list_id)
    if lst is None or lst.deleted_at is not None:
        raise _err(404, "invite_invalid")
    return inv


@router.get("/invites/{token}")
async def invite_preview(token: str, request: Request, user: User = Depends(current_user)) -> dict:
    async with request.app.state.db.sessionmaker() as s:
        inv = await _invite_by_token(s, token)
        lst = await s.get(ShoppingList, inv.list_id)
        inviter = await s.get(User, inv.created_by)
        return {
            "list_name": lst.name,
            "inviter": inviter.display_name,
            "already_member": await _membership(s, inv.list_id, user.id) is not None,
        }


@router.post("/invites/{token}/accept")
async def invite_accept(token: str, request: Request, user: User = Depends(current_user)) -> dict:
    db = request.app.state.db
    async with db.write_lock, db.sessionmaker() as s, s.begin():
        inv = await _invite_by_token(s, token)
        # An existing member keeps their role and does not use up the invite.
        if await _add_member(s, inv.list_id, user.id, inv.created_by):
            inv.uses += 1
        list_id = inv.list_id
    request.app.state.broadcaster.notify()
    return {"list_id": list_id}


# ---------- history ----------


@router.get("/lists/{list_id}/events")
async def list_events(
    list_id: str,
    request: Request,
    before: str | None = None,
    limit: int = Query(50, ge=1, le=200),
    user: User = Depends(current_user),
) -> dict:
    async with request.app.state.db.sessionmaker() as s:
        if await _membership(s, list_id, user.id) is None:
            raise _err(404, "not_found")
        q = select(Event).where(Event.list_id == list_id)
        if before:
            cut = await s.get(Event, before)
            if cut is not None and cut.list_id == list_id:
                q = q.where(
                    or_(
                        Event.created_at < cut.created_at,
                        (Event.created_at == cut.created_at) & (Event.id < cut.id),
                    )
                )
        rows = (
            await s.scalars(q.order_by(Event.created_at.desc(), Event.id.desc()).limit(limit + 1))
        ).all()
        more = len(rows) > limit
        rows = rows[:limit]
        ids = {e.user_id for e in rows}
        ids |= {e.payload["user_id"] for e in rows if e.payload and "user_id" in e.payload}
        users = (await s.scalars(select(User).where(User.id.in_(ids)))).all() if ids else []
        item_ids = {e.item_id for e in rows if e.item_id}
        names = (
            dict((await s.execute(select(Item.id, Item.name).where(Item.id.in_(item_ids)))).all())
            if item_ids
            else {}
        )
        return {
            # item_name is the item's current name, so history reads well after renames/deletes
            "events": [{**to_row(e), "item_name": names.get(e.item_id)} for e in rows],
            "users": [public_user(u) for u in users],
            "more": more,
        }
