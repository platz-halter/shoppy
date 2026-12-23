"""OIDC authorization-code flow (with PKCE) against Authentik, handled entirely by the backend.

Authlib keeps the flow state (state, nonce, PKCE verifier) in a short-lived signed cookie that is
only sent to /api/auth. After the callback we drop it and issue shoppy's own opaque session cookie,
so the SPA never sees tokens.
"""

import logging
import secrets
from urllib.parse import urlencode

from authlib.integrations.base_client.errors import OAuthError
from authlib.integrations.starlette_client import OAuth
from fastapi import APIRouter, FastAPI, HTTPException, Request
from fastapi.responses import RedirectResponse
from sqlalchemy import select
from starlette.middleware.sessions import SessionMiddleware

from shoppy.auth.sessions import create_session, safe_next, set_session_cookie
from shoppy.config import Settings
from shoppy.models import User

log = logging.getLogger("shoppy.oidc")
router = APIRouter(prefix="/auth")

AVATAR_COLORS = [
    "#e91e63", "#9c27b0", "#673ab7", "#3f51b5", "#2196f3", "#009688",
    "#4caf50", "#ff9800", "#ff5722", "#795548",
]  # fmt: skip


def install(app: FastAPI, settings: Settings) -> None:
    app.add_middleware(
        SessionMiddleware,
        secret_key=settings.session_secret,
        session_cookie="shoppy_oidc",
        path="/api/auth",
        max_age=600,
        same_site="lax",
        https_only=settings.secure_cookies,
    )
    oauth = OAuth()
    oauth.register(
        "authentik",
        client_id=settings.oidc_client_id,
        client_secret=settings.oidc_client_secret,
        server_metadata_url=settings.oidc_issuer.rstrip("/") + "/.well-known/openid-configuration",
        client_kwargs={"scope": "openid profile email", "code_challenge_method": "S256"},
    )
    app.state.oauth = oauth


def _provider(request: Request):
    oauth = getattr(request.app.state, "oauth", None)
    if oauth is None:
        raise HTTPException(status_code=404, detail="Not found")
    return oauth.authentik


@router.get("/login")
async def login(request: Request, next: str = "/") -> RedirectResponse:
    provider = _provider(request)
    request.session.clear()
    request.session["next"] = safe_next(next)
    try:
        return await provider.authorize_redirect(request, request.app.state.settings.redirect_uri)
    except Exception:  # Authentik unreachable / wrong issuer URL: show a message, not a 500
        log.exception("OIDC discovery failed for %s", request.app.state.settings.oidc_issuer)
        return _failure(request, "provider")


def _failure(request: Request, reason: str) -> RedirectResponse:
    request.session.clear()
    return RedirectResponse("/?" + urlencode({"auth_error": reason}), status_code=303)


@router.get("/callback")
async def callback(request: Request) -> RedirectResponse:
    provider = _provider(request)
    settings: Settings = request.app.state.settings
    if "next" not in request.session:  # no login in progress (expired, replayed or forged)
        return _failure(request, "state")
    target = safe_next(request.session.get("next"))
    if request.query_params.get("error"):  # e.g. access_denied from an Authentik policy
        return _failure(request, "denied")
    try:
        token = await provider.authorize_access_token(request)
    except OAuthError:
        return _failure(request, "state")
    except Exception:  # provider unreachable, bad signature, ... never leak details
        return _failure(request, "provider")
    claims = token.get("userinfo") or {}
    sub = claims.get("sub")
    if not sub:
        return _failure(request, "provider")

    user_id = await _upsert_user(request, str(sub), claims)
    cookie = await create_session(
        request.app.state.db, user_id, settings.session_days, request.headers.get("user-agent")
    )
    request.session.clear()
    resp = RedirectResponse(target, status_code=303)
    set_session_cookie(resp, cookie, settings)
    return resp


async def _upsert_user(request: Request, sub: str, claims: dict) -> str:
    username = (
        claims.get("preferred_username") or (claims.get("email") or "").split("@")[0] or sub
    )[:100]
    display = (claims.get("name") or username)[:100]
    email = claims.get("email")
    db = request.app.state.db
    async with db.write_lock, db.sessionmaker() as s, s.begin():
        user = await s.scalar(select(User).where(User.oidc_sub == sub))
        if user is None:
            user = User(
                oidc_sub=sub, username=username, display_name=display, email=email,
                avatar_color=secrets.choice(AVATAR_COLORS),
            )  # fmt: skip
            s.add(user)
            await s.flush()
        else:  # keep profile data in step with Authentik
            user.username, user.display_name, user.email = username, display, email
        return user.id
