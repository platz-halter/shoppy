import asyncio
import json

import pytest
import websockets
from conftest import live_login, uid
from websockets.exceptions import ConnectionClosed


async def recv(ws, timeout: float = 3.0) -> dict:
    """Next non-ping message."""
    while True:
        msg = json.loads(await asyncio.wait_for(ws.recv(), timeout))
        if msg["type"] != "ping":
            return msg


async def silent(ws, seconds: float = 0.4) -> bool:
    try:
        await asyncio.wait_for(ws.recv(), seconds)
    except TimeoutError:
        return True
    return False


@pytest.fixture
async def users(live_server):
    anna, anna_hdr = await live_login(live_server, "anna")
    ben, ben_hdr = await live_login(live_server, "ben")
    yield live_server, anna, anna_hdr, ben, ben_hdr
    await anna.c.aclose()
    await ben.c.aclose()


async def test_ws_requires_session(live_server):
    with pytest.raises(ConnectionClosed) as e:
        async with websockets.connect(f"ws://{live_server}/api/ws") as ws:
            await ws.recv()
    assert e.value.rcvd.code == 4401


async def test_ws_rejects_foreign_origin(users):
    host, _anna, hdr, _ben, _ = users
    with pytest.raises(ConnectionClosed) as e:
        async with websockets.connect(
            f"ws://{host}/api/ws", additional_headers=hdr, origin="http://evil.example"
        ) as ws:
            await ws.recv()
    assert e.value.rcvd.code == 4403


async def test_first_message_is_catch_up_then_live_changes(users):
    host, anna, hdr, _ben, _ = users
    list_id = await anna.new_list("Familie")
    await anna.new_item(list_id, "Milch")

    async with websockets.connect(f"ws://{host}/api/ws?since=0", additional_headers=hdr) as ws:
        catch_up = await recv(ws)
        assert catch_up["type"] == "changes"
        assert [i["name"] for i in catch_up["items"]] == ["Milch"]
        assert len(catch_up["categories"]) == 20

        await anna.new_item(list_id, "Brot")
        live = await recv(ws)
        assert [i["name"] for i in live["items"]] == ["Brot"]
        assert live["seq"] > catch_up["seq"]
        assert live["categories"] == []  # only what changed


async def test_catch_up_respects_since_and_sends_empty_first_message(users):
    host, anna, hdr, _ben, _ = users
    list_id = await anna.new_list()
    await anna.new_item(list_id, "Milch")
    cursor = (await anna.sync())["seq"]
    async with websockets.connect(
        f"ws://{host}/api/ws?since={cursor}", additional_headers=hdr
    ) as ws:
        first = await recv(ws)  # empty, but tells the client it is caught up
        assert first["items"] == [] and first["seq"] == cursor
        assert await silent(ws)


async def test_changes_made_while_disconnected_arrive_on_reconnect(users):
    host, anna, hdr, _ben, _ = users
    list_id = await anna.new_list()
    async with websockets.connect(f"ws://{host}/api/ws", additional_headers=hdr) as ws:
        cursor = (await recv(ws))["seq"]
    await anna.new_item(list_id, "Verpasst")
    async with websockets.connect(
        f"ws://{host}/api/ws?since={cursor}", additional_headers=hdr
    ) as ws:
        assert [i["name"] for i in (await recv(ws))["items"]] == ["Verpasst"]


async def test_other_member_receives_changes_non_member_does_not(users, add_member):
    host, anna, anna_hdr, ben, ben_hdr = users
    list_id = await anna.new_list("Privat")
    async with (
        websockets.connect(f"ws://{host}/api/ws", additional_headers=anna_hdr) as aws,
        websockets.connect(f"ws://{host}/api/ws", additional_headers=ben_hdr) as bws,
    ):
        await recv(aws)
        await recv(bws)
        await anna.new_item(list_id, "Geheim")
        assert [i["name"] for i in (await recv(aws))["items"]] == ["Geheim"]
        assert await silent(bws)  # Ben is not a member: nothing arrives

        await add_member(list_id, ben.user_id)
        await anna.new_item(list_id, "Nach dem Beitritt")
        got = await recv(bws)
        # Joining delivers the list's FULL state (old rows included), not only the new item.
        assert sorted(i["name"] for i in got["items"]) == ["Geheim", "Nach dem Beitritt"]


async def test_removed_member_is_told_to_purge(users, add_member, remove_member):
    host, anna, anna_hdr, ben, ben_hdr = users
    list_id = await anna.new_list()
    await add_member(list_id, ben.user_id)
    async with websockets.connect(f"ws://{host}/api/ws", additional_headers=ben_hdr) as bws:
        await recv(bws)
        await remove_member(list_id, ben.user_id)
        # Nothing flows without a commit through /api/ops: trigger a wake the normal way.
        await anna.new_item(list_id, "x")
        got = await recv(bws)
        assert got["removed_lists"] == [list_id] and got["items"] == []


async def test_bursts_coalesce_and_nothing_is_lost(users):
    host, anna, hdr, _ben, _ = users
    list_id = await anna.new_list()
    async with websockets.connect(f"ws://{host}/api/ws", additional_headers=hdr) as ws:
        await recv(ws)
        names = [f"Item {n}" for n in range(15)]
        await asyncio.gather(*(anna.new_item(list_id, n) for n in names))
        seen: set[str] = set()
        while len(seen) < len(names):
            seen |= {i["name"] for i in (await recv(ws))["items"]}
        assert seen == set(names)


async def test_rejected_ops_do_not_broadcast(users):
    host, anna, hdr, ben, _ = users
    list_id = await anna.new_list()
    async with websockets.connect(f"ws://{host}/api/ws", additional_headers=hdr) as ws:
        await recv(ws)
        res = await ben.op(
            type="item.create", item={"id": uid(), "list_id": list_id, "name": "Nein"}
        )
        assert res["status"] == "rejected"
        assert await silent(ws)
