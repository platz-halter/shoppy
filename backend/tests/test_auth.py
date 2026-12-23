import httpx
import pytest
from pydantic import ValidationError

from shoppy.config import Settings
from shoppy.main import create_app


async def test_unauthenticated_is_401(app):
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as c:
        assert (await c.get("/api/me")).status_code == 401
        assert (await c.get("/api/sync")).status_code == 401


async def test_dev_login_and_me(anna):
    me = (await anna.c.get("/api/me")).json()
    assert me["username"] == "anna" and me["locale"] == "de" and me["theme"] == "system"


async def test_patch_me(anna):
    r = await anna.c.patch("/api/me", json={"locale": "en", "theme": "dark"})
    assert r.status_code == 200 and r.json()["locale"] == "en"
    assert (await anna.c.get("/api/me")).json()["theme"] == "dark"
    assert (await anna.c.patch("/api/me", json={"locale": "fr"})).status_code == 422


async def test_logout_invalidates_session(anna):
    assert (await anna.c.post("/api/auth/logout")).status_code == 204
    assert (await anna.c.get("/api/me")).status_code == 401


async def test_state_changing_calls_need_csrf_header(app, anna):
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test", cookies=anna.c.cookies
    ) as c:
        r = await c.patch("/api/me", json={"theme": "dark"})
        assert r.status_code == 403


async def test_dev_users_and_unknown_user(app, anna):
    users = (await anna.c.get("/api/auth/dev-users")).json()
    assert {u["username"] for u in users} == {"anna", "ben"}
    assert (await anna.c.get("/api/auth/dev-login", params={"user": "nobody"})).status_code == 404


async def test_open_redirect_is_blocked(app, anna):
    r = await anna.c.get("/api/auth/dev-login", params={"user": "ben", "next": "//evil.com"})
    assert r.headers["location"] == "/"


def test_dev_mode_refused_for_public_urls():
    with pytest.raises(ValidationError):
        Settings(auth_mode="dev", public_url="https://shoppy.example.com")
    Settings(auth_mode="dev", public_url="http://localhost:8000")
    Settings(auth_mode="dev", public_url="https://shoppy.test")


async def test_dev_endpoints_hidden_in_oidc_mode(tmp_path):
    app = create_app(
        Settings(
            auth_mode="oidc",
            data_dir=tmp_path,
            static_dir=tmp_path / "x",
            session_secret="x" * 40,
            oidc_issuer="https://auth.test/o/shoppy/",
            oidc_client_id="cid",
            oidc_client_secret="s",
        )  # fmt: skip
    )
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as c:
            assert (await c.get("/api/auth/dev-login", params={"user": "anna"})).status_code == 404
