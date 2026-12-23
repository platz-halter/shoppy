from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict

from shoppy.auth.deps import current_user
from shoppy.models import User

router = APIRouter()


class MePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    locale: Literal["de", "en"] | None = None
    theme: Literal["system", "light", "dark"] | None = None


def _me(u: User) -> dict:
    return {
        "id": u.id,
        "username": u.username,
        "display_name": u.display_name,
        "avatar_color": u.avatar_color,
        "locale": u.locale,
        "theme": u.theme,
    }


@router.get("/me")
async def get_me(user: User = Depends(current_user)) -> dict:
    return _me(user)


@router.patch("/me")
async def patch_me(body: MePatch, request: Request, user: User = Depends(current_user)) -> dict:
    db = request.app.state.db
    async with db.write_lock, db.sessionmaker() as s, s.begin():
        u = await s.get(User, user.id)
        for k in body.model_fields_set:
            setattr(u, k, getattr(body, k))
    return _me(u)
