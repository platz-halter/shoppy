"""OIDC login against a fake Authentik (respx-mocked discovery, JWKS and token endpoint)."""

import time
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
import respx
from joserfc import jwt
from joserfc.jwk import RSAKey
from sqlalchemy import select

from shoppy.config import Settings
from shoppy.main import create_app
from shoppy.models import Session, User

ISSUER = "https://auth.test/application/o/shoppy/"
SECRET = "x" * 40


class FakeAuthentik:
    def __init__(self) -> None:
        self.key = RSAKey.generate_key(2048, auto_kid=True)
        self.claims: dict = {
            "sub": "abc123", "preferred_username": "carla", "name": "Carla Beispiel",
            "email": "carla@example.test",
        }  # fmt: skip
        self.issuer = ISSUER
        self.nonce = ""
        self.token_calls = 0

    def token(self, request: httpx.Request) -> httpx.Response:
        self.token_calls += 1
        now = int(time.time())
        claims = {
            "iss": self.issuer, "aud": "cid", "iat": now, "exp": now + 300,
            "nonce": self.nonce, **self.claims,
        }  # fmt: skip
        id_token = jwt.encode({"alg": "RS256", "kid": self.key.kid}, claims, self.key)
        return httpx.Response(
            200, json={"access_token": "at", "token_type": "Bearer", "id_token": id_token}
        )

    def install(self, router: respx.MockRouter) -> None:
        router.get(ISSUER + ".well-known/openid-configuration").respond(
            json={
                "issuer": ISSUER,
                "authorization_endpoint": "https://auth.test/application/o/authorize/",
                "token_endpoint": "https://auth.test/application/o/token/",
                "jwks_uri": ISSUER + "jwks/",
                "userinfo_endpoint": "https://auth.test/application/o/userinfo/",
                "response_types_supported": ["code"],
                "id_token_signing_alg_values_supported": ["RS256"],
                "code_challenge_methods_supported": ["S256"],
            }
        )
        router.get(ISSUER + "jwks/").respond(json={"keys": [self.key.as_dict(private=False)]})
        router.post("https://auth.test/application/o/token/").mock(side_effect=self.token)


@pytest.fixture
def fake():
    f = FakeAuthentik()
    with respx.mock(assert_all_called=False) as router:
        router.route(host="test").pass_through()  # our own app under httpx.ASGITransport
        f.install(router)
        yield f


@pytest.fixture
async def oidc_app(tmp_path, fake):
    settings = Settings(
        auth_mode="oidc", public_url="http://localhost:8000", data_dir=tmp_path,
        static_dir=tmp_path / "x", session_secret=SECRET, oidc_issuer=ISSUER,
        oidc_client_id="cid", oidc_client_secret="csecret",
    )  # fmt: skip
    app = create_app(settings)
    async with app.router.lifespan_context(app):
        yield app


def client(app) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test", headers={"X-Shoppy": "1"}
    )


async def start_login(c: httpx.AsyncClient, fake: FakeAuthentik, next: str = "/") -> dict:
    r = await c.get("/api/auth/login", params={"next": next})
    assert r.status_code == 302, r.text
    loc = urlparse(r.headers["location"])
    assert loc.netloc == "auth.test"
    q = {k: v[0] for k, v in parse_qs(loc.query).items()}
    assert q["code_challenge_method"] == "S256" and q["client_id"] == "cid"
    assert q["redirect_uri"] == "http://localhost:8000/api/auth/callback"
    fake.nonce = q["nonce"]
    return q


async def test_happy_path(oidc_app, fake):
    async with client(oidc_app) as c:
        q = await start_login(c, fake, next="/invite/tok")
        r = await c.get("/api/auth/callback", params={"code": "c", "state": q["state"]})
        assert r.status_code == 303 and r.headers["location"] == "/invite/tok"
        assert "shoppy_session" in r.headers["set-cookie"]
        assert "HttpOnly" in r.headers["set-cookie"]
        me = await c.get("/api/me")
        assert me.status_code == 200
        assert me.json()["display_name"] == "Carla Beispiel"
    async with oidc_app.state.db.sessionmaker() as s:
        u = await s.scalar(select(User).where(User.oidc_sub == "abc123"))
        assert u and u.username == "carla" and u.email == "carla@example.test"
        assert u.last_login_at is not None


async def test_second_login_updates_profile_without_duplicate(oidc_app, fake):
    for name in ("Carla", "Carla Neu"):
        fake.claims["name"] = name
        async with client(oidc_app) as c:
            q = await start_login(c, fake)
            r = await c.get("/api/auth/callback", params={"code": "c", "state": q["state"]})
            assert r.status_code == 303
    async with oidc_app.state.db.sessionmaker() as s:
        users = (await s.scalars(select(User).where(User.oidc_sub == "abc123"))).all()
        assert len(users) == 1 and users[0].display_name == "Carla Neu"
        assert len((await s.scalars(select(Session))).all()) == 2


async def test_bad_state_is_rejected(oidc_app, fake):
    async with client(oidc_app) as c:
        await start_login(c, fake)
        r = await c.get("/api/auth/callback", params={"code": "c", "state": "forged"})
        assert r.status_code == 303 and "auth_error=state" in r.headers["location"]
        assert fake.token_calls == 0
        assert (await c.get("/api/me")).status_code == 401


async def test_callback_without_login_is_rejected(oidc_app, fake):
    async with client(oidc_app) as c:
        r = await c.get("/api/auth/callback", params={"code": "c", "state": "s"})
        assert "auth_error=state" in r.headers["location"]
        assert (await c.get("/api/me")).status_code == 401


async def test_state_cannot_be_replayed(oidc_app, fake):
    async with client(oidc_app) as c:
        q = await start_login(c, fake)
        params = {"code": "c", "state": q["state"]}
        assert (
            "auth_error"
            not in (await c.get("/api/auth/callback", params=params)).headers["location"]
        )
        again = await c.get("/api/auth/callback", params=params)
        assert "auth_error=state" in again.headers["location"]


async def test_token_from_unknown_issuer_is_rejected(oidc_app, fake):
    async with client(oidc_app) as c:
        q = await start_login(c, fake)
        fake.issuer = "https://evil.test/"
        r = await c.get("/api/auth/callback", params={"code": "c", "state": q["state"]})
        assert "auth_error=provider" in r.headers["location"]
        assert (await c.get("/api/me")).status_code == 401


async def test_wrong_nonce_is_rejected(oidc_app, fake):
    async with client(oidc_app) as c:
        q = await start_login(c, fake)
        fake.nonce = "not-the-one"
        r = await c.get("/api/auth/callback", params={"code": "c", "state": q["state"]})
        assert "auth_error" in r.headers["location"]
        assert (await c.get("/api/me")).status_code == 401


async def test_token_signed_with_foreign_key_is_rejected(oidc_app, fake):
    async with client(oidc_app) as c:
        q = await start_login(c, fake)
        fake.key = RSAKey.generate_key(2048, auto_kid=True)  # JWKS still serves the old key
        r = await c.get("/api/auth/callback", params={"code": "c", "state": q["state"]})
        assert "auth_error" in r.headers["location"]
        assert (await c.get("/api/me")).status_code == 401


async def test_provider_denied_access(oidc_app, fake):
    async with client(oidc_app) as c:
        q = await start_login(c, fake)
        r = await c.get(
            "/api/auth/callback", params={"error": "access_denied", "state": q["state"]}
        )
        assert "auth_error=denied" in r.headers["location"]


async def test_open_redirect_blocked(oidc_app, fake):
    async with client(oidc_app) as c:
        q = await start_login(c, fake, next="//evil.test")
        r = await c.get("/api/auth/callback", params={"code": "c", "state": q["state"]})
        assert r.headers["location"] == "/"


async def test_logout_ends_session(oidc_app, fake):
    async with client(oidc_app) as c:
        q = await start_login(c, fake)
        await c.get("/api/auth/callback", params={"code": "c", "state": q["state"]})
        assert (await c.post("/api/auth/logout")).status_code == 204
        assert (await c.get("/api/me")).status_code == 401


async def test_login_route_absent_in_dev_mode(app):
    async with client(app) as c:
        assert (await c.get("/api/auth/login")).status_code == 404


def test_config_validation(tmp_path):
    ok = {
        "auth_mode": "oidc", "public_url": "https://shoppy.example.com", "oidc_issuer": ISSUER,
        "oidc_client_id": "cid", "oidc_client_secret": "s", "session_secret": SECRET,
    }  # fmt: skip
    Settings(**ok).check_oidc()
    for bad in (
        {"session_secret": "change-me"},
        {"session_secret": "short"},
        {"oidc_client_secret": ""},
        {"oidc_client_id": "change-me"},
        {"oidc_issuer": ""},
        {"public_url": "http://shoppy.example.com"},
    ):
        with pytest.raises(RuntimeError):
            Settings(**{**ok, **bad}).check_oidc()


def test_secret_files(tmp_path):
    (tmp_path / "sess").write_text(SECRET + "\n")
    (tmp_path / "cs").write_text("from-file\n")
    s = Settings(
        auth_mode="oidc", session_secret_file=tmp_path / "sess",
        oidc_client_secret_file=tmp_path / "cs",
    )  # fmt: skip
    assert s.session_secret == SECRET and s.oidc_client_secret == "from-file"
    with pytest.raises(ValueError):
        Settings(session_secret_file=tmp_path / "missing")


async def test_unreachable_provider_redirects_with_message(tmp_path):
    settings = Settings(
        auth_mode="oidc", public_url="http://localhost:8000", data_dir=tmp_path,
        static_dir=tmp_path / "x", session_secret=SECRET, oidc_issuer=ISSUER,
        oidc_client_id="cid", oidc_client_secret="csecret",
    )  # fmt: skip
    app = create_app(settings)
    with respx.mock(assert_all_called=False) as router:
        router.route(host="test").pass_through()
        router.get(ISSUER + ".well-known/openid-configuration").mock(
            side_effect=httpx.ConnectError("down")
        )
        async with app.router.lifespan_context(app), client(app) as c:
            r = await c.get("/api/auth/login")
    assert r.status_code == 303 and "auth_error=provider" in r.headers["location"]
