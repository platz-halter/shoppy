from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import RedirectResponse
from sqlalchemy import select

from shoppy.auth.sessions import COOKIE, create_session
from shoppy.models import User

router = APIRouter(prefix="/auth")


def _require_dev(request: Request) -> None:
    if request.app.state.settings.auth_mode != "dev":
        raise HTTPException(status_code=404, detail="Not found")


@router.get("/dev-users")
async def dev_users(request: Request) -> list[dict[str, str]]:
    _require_dev(request)
    async with request.app.state.db.sessionmaker() as s:
        rows = (await s.scalars(select(User).where(User.oidc_sub.like("dev:%")))).all()
    return [{"username": u.username, "display_name": u.display_name} for u in rows]


@router.get("/dev-login")
async def dev_login(request: Request, user: str, next: str = "/") -> RedirectResponse:
    _require_dev(request)
    settings = request.app.state.settings
    db = request.app.state.db
    async with db.sessionmaker() as s:
        u = await s.scalar(select(User).where(User.oidc_sub == f"dev:{user}"))
    if u is None:
        raise HTTPException(status_code=404, detail="Unknown dev user")
    token = await create_session(db, u.id, settings.session_days, request.headers.get("user-agent"))
    target = next if next.startswith("/") and not next.startswith("//") else "/"
    resp = RedirectResponse(target, status_code=303)
    resp.set_cookie(
        COOKIE, token, max_age=settings.session_days * 86400, httponly=True,
        secure=settings.secure_cookies, samesite="lax", path="/",
    )  # fmt: skip
    return resp
