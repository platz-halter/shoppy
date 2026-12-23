import uuid

import httpx
import pytest

from shoppy.config import Settings
from shoppy.main import create_app
from shoppy.models import ListMember
from shoppy.seed import dev_user_id
from shoppy.sync.seq import next_seq


def uid() -> str:
    return str(uuid.uuid4())


class Api:
    """Thin test helper around an authenticated httpx client."""

    def __init__(self, client: httpx.AsyncClient, user_id: str) -> None:
        self.c = client
        self.user_id = user_id

    async def ops(self, *ops: dict) -> list[dict]:
        r = await self.c.post("/api/ops", json={"ops": list(ops)})
        assert r.status_code == 200, r.text
        return r.json()["results"]

    async def op(self, **op) -> dict:
        op.setdefault("op_id", uid())
        return (await self.ops(op))[0]

    async def sync(self, since: int = 0) -> dict:
        r = await self.c.get("/api/sync", params={"since": since})
        assert r.status_code == 200, r.text
        return r.json()

    async def new_list(self, name: str = "Supermarkt") -> str:
        list_id = uid()
        res = await self.op(type="list.create", list={"id": list_id, "name": name})
        assert res["status"] == "applied", res
        return list_id

    async def new_item(self, list_id: str, name: str = "Milch", **fields) -> str:
        item_id = uid()
        res = await self.op(
            type="item.create", item={"id": item_id, "list_id": list_id, "name": name, **fields}
        )
        assert res["status"] == "applied", res
        return item_id

    async def item(self, item_id: str, since: int = 0) -> dict:
        return next(i for i in (await self.sync(since))["items"] if i["id"] == item_id)


@pytest.fixture
async def app(tmp_path):
    settings = Settings(auth_mode="dev", data_dir=tmp_path, static_dir=tmp_path / "no-static")
    app = create_app(settings)
    async with app.router.lifespan_context(app):
        yield app


async def _login(app, username: str) -> Api:
    client = httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://test",
        headers={"X-Shoppy": "1"},
    )
    r = await client.get("/api/auth/dev-login", params={"user": username})
    assert r.status_code == 303
    return Api(client, dev_user_id(username))


@pytest.fixture
async def anna(app):
    api = await _login(app, "anna")
    yield api
    await api.c.aclose()


@pytest.fixture
async def ben(app):
    api = await _login(app, "ben")
    yield api
    await api.c.aclose()


@pytest.fixture
def add_member(app):
    """Add a user to a list directly (the invite/member endpoints arrive in phase 5)."""

    async def _add(list_id: str, user_id: str, role: str = "editor") -> None:
        db = app.state.db
        async with db.write_lock, db.sessionmaker() as s, s.begin():
            seq = await next_seq(s)
            existing = await s.get(ListMember, (list_id, user_id))
            if existing:
                existing.deleted_at, existing.seq = None, seq
            else:
                s.add(
                    ListMember(
                        list_id=list_id, user_id=user_id, role=role, added_by=user_id, seq=seq
                    )
                )

    return _add


@pytest.fixture
def remove_member(app):
    from shoppy.models import utcnow

    async def _remove(list_id: str, user_id: str) -> None:
        db = app.state.db
        async with db.write_lock, db.sessionmaker() as s, s.begin():
            m = await s.get(ListMember, (list_id, user_id))
            m.deleted_at, m.seq = utcnow(), await next_seq(s)

    return _remove


@pytest.fixture
async def live_server(app):
    """Real uvicorn server on a free port (ASGI test transports cannot do WebSockets)."""
    import asyncio
    import socket

    import uvicorn

    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    server = uvicorn.Server(
        uvicorn.Config(app, host="127.0.0.1", port=port, lifespan="off", log_level="warning")
    )
    task = asyncio.create_task(server.serve())
    while not server.started:
        await asyncio.sleep(0.01)
    yield f"127.0.0.1:{port}"
    server.should_exit = True
    await task


async def live_login(host: str, username: str) -> tuple[Api, dict]:
    """Log in over real HTTP; returns an Api plus the cookie header for WebSocket connects."""
    client = httpx.AsyncClient(base_url=f"http://{host}", headers={"X-Shoppy": "1"})
    r = await client.get("/api/auth/dev-login", params={"user": username})
    assert r.status_code == 303
    cookie = "; ".join(f"{k}={v}" for k, v in client.cookies.items())
    return Api(client, dev_user_id(username)), {"Cookie": cookie}
