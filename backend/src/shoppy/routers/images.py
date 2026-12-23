"""Item photos: upload (multipart, client-chosen id), serve, delete."""

import asyncio
import re
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import func, select

from shoppy.auth.deps import current_user
from shoppy.images import MAX_BYTES, InvalidImage, process
from shoppy.models import Event, Item, ItemImage, ListMember, User, utcnow
from shoppy.sync.changes import to_row
from shoppy.sync.seq import next_seq

router = APIRouter()

MAX_PER_ITEM = 10
_UUID = re.compile(r"^[0-9a-fA-F-]{32,36}$")
_CACHE = {
    "Cache-Control": "private, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
}


def _dir(request: Request) -> Path:
    d = request.app.state.settings.data_dir / "images"
    d.mkdir(parents=True, exist_ok=True)
    return d


async def _is_member(s, list_id: str, user_id: str) -> bool:
    m = await s.get(ListMember, (list_id, user_id))
    return m is not None and m.deleted_at is None


@router.post("/items/{item_id}/images", status_code=201)
async def upload_image(
    item_id: str,
    request: Request,
    file: Annotated[UploadFile, File()],
    id: Annotated[str, Form()],
    user: User = Depends(current_user),
) -> dict:
    if not _UUID.match(id):
        raise HTTPException(422, "invalid_id")
    # Read with a hard cap so an oversized body never sits fully in memory.
    data = await file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "too_large")

    db = request.app.state.db
    async with db.sessionmaker() as s:
        item = await s.get(Item, item_id)
        if (
            item is None
            or item.deleted_at is not None
            or not await _is_member(s, item.list_id, user.id)
        ):
            raise HTTPException(404, "not_found")
        existing = await s.get(ItemImage, id)
    if existing is not None:
        # Retry of an upload that already succeeded (idempotent on the client's id).
        if (
            existing.item_id == item_id
            and existing.uploaded_by == user.id
            and not existing.deleted_at
        ):
            return to_row(existing)
        raise HTTPException(409, "id_taken")

    try:
        processed = await asyncio.to_thread(process, data)
    except InvalidImage:
        raise HTTPException(400, "not_an_image") from None

    folder = _dir(request)
    async with db.write_lock, db.sessionmaker() as s, s.begin():
        item = await s.get(Item, item_id)
        if (
            item is None
            or item.deleted_at is not None
            or not await _is_member(s, item.list_id, user.id)
        ):
            raise HTTPException(404, "not_found")
        count = await s.scalar(
            select(func.count())
            .select_from(ItemImage)
            .where(ItemImage.item_id == item_id, ItemImage.deleted_at.is_(None))
        )
        if (count or 0) >= MAX_PER_ITEM:
            raise HTTPException(409, "too_many_images")
        (folder / f"{id}.webp").write_bytes(processed.full)
        (folder / f"{id}_thumb.webp").write_bytes(processed.thumb)
        row = ItemImage(
            id=id,
            item_id=item_id,
            list_id=item.list_id,
            uploaded_by=user.id,
            width=processed.width,
            height=processed.height,
            seq=await next_seq(s),
        )
        s.add(row)
        s.add(Event(list_id=item.list_id, item_id=item_id, user_id=user.id, type="image_added"))
        await s.flush()
        result = to_row(row)
    request.app.state.broadcaster.notify()
    return result


async def _visible(request: Request, image_id: str, user: User) -> ItemImage:
    async with request.app.state.db.sessionmaker() as s:
        img = await s.get(ItemImage, image_id)
        if (
            img is None
            or img.deleted_at is not None
            or not await _is_member(s, img.list_id, user.id)
        ):
            raise HTTPException(404, "not_found")
        return img


@router.get("/images/{image_id}")
async def get_image(image_id: str, request: Request, user: User = Depends(current_user)):
    img = await _visible(request, image_id, user)
    return FileResponse(_dir(request) / f"{img.id}.webp", media_type="image/webp", headers=_CACHE)


@router.get("/images/{image_id}/thumb")
async def get_thumb(image_id: str, request: Request, user: User = Depends(current_user)):
    img = await _visible(request, image_id, user)
    return FileResponse(
        _dir(request) / f"{img.id}_thumb.webp", media_type="image/webp", headers=_CACHE
    )


@router.delete("/images/{image_id}")
async def delete_image(image_id: str, request: Request, user: User = Depends(current_user)) -> dict:
    db = request.app.state.db
    async with db.write_lock, db.sessionmaker() as s, s.begin():
        img = await s.get(ItemImage, image_id)
        if (
            img is None
            or img.deleted_at is not None
            or not await _is_member(s, img.list_id, user.id)
        ):
            raise HTTPException(404, "not_found")
        img.deleted_at, img.seq = utcnow(), await next_seq(s)
        s.add(
            Event(list_id=img.list_id, item_id=img.item_id, user_id=user.id, type="image_removed")
        )
    folder = _dir(request)
    for name in (f"{image_id}.webp", f"{image_id}_thumb.webp"):
        (folder / name).unlink(missing_ok=True)  # the tombstone stays; the pixels do not
    request.app.state.broadcaster.notify()
    return {"ok": True}
