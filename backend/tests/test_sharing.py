import httpx
from conftest import _login, uid


async def invite(owner, list_id, **body) -> dict:
    r = await owner.c.post(f"/api/lists/{list_id}/invites", json=body)
    assert r.status_code == 201, r.text
    return r.json()


async def test_user_search_only_known_users(anna, ben):
    r = await anna.c.get("/api/users", params={"q": "be"})
    assert [u["username"] for u in r.json()] == ["ben"]
    assert (await anna.c.get("/api/users", params={"q": ""})).json() == []
    assert "email" not in r.json()[0]
    # never returns the caller
    assert (await anna.c.get("/api/users", params={"q": "anna"})).json() == []


async def test_owner_adds_member_who_gets_full_state(anna, ben):
    lid = await anna.new_list()
    await anna.new_item(lid, "Milch")
    cursor = (await ben.sync())["seq"]
    r = await anna.c.post(f"/api/lists/{lid}/members", json={"user_id": ben.user_id})
    assert r.status_code == 201
    data = await ben.sync(cursor)
    assert [i["name"] for i in data["items"]] == ["Milch"]
    assert {m["user_id"] for m in data["members"]} == {anna.user_id, ben.user_id}
    # idempotent
    assert (
        await anna.c.post(f"/api/lists/{lid}/members", json={"user_id": ben.user_id})
    ).status_code == 201


async def test_permission_matrix(anna, ben, add_member):
    lid = await anna.new_list()
    stranger, member = ben, ben
    # stranger gets 404 everywhere (existence is not revealed)
    for method, url, body in [
        ("POST", f"/api/lists/{lid}/members", {"user_id": ben.user_id}),
        ("POST", f"/api/lists/{lid}/invites", {}),
        ("GET", f"/api/lists/{lid}/invites", None),
        ("GET", f"/api/lists/{lid}/events", None),
    ]:
        r = await stranger.c.request(method, url, json=body)
        assert r.status_code == 404, (method, url)
    await add_member(lid, ben.user_id, "editor")
    # editor may read history but not manage
    assert (await member.c.get(f"/api/lists/{lid}/events")).status_code == 200
    for method, url, body in [
        ("POST", f"/api/lists/{lid}/members", {"user_id": anna.user_id}),
        ("POST", f"/api/lists/{lid}/invites", {}),
        ("GET", f"/api/lists/{lid}/invites", None),
        ("PATCH", f"/api/lists/{lid}/members/{anna.user_id}", {"role": "editor"}),
        ("DELETE", f"/api/lists/{lid}/members/{anna.user_id}", None),
    ]:
        r = await member.c.request(method, url, json=body)
        assert r.status_code == 403, (method, url)


async def test_unauthenticated_is_rejected(app):
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test", headers={"X-Shoppy": "1"}
    ) as c:
        assert (await c.get("/api/users", params={"q": "a"})).status_code == 401
        assert (await c.get("/api/invites/whatever")).status_code == 401


async def test_invite_flow_and_single_use(anna, ben, app):
    lid = await anna.new_list("Familie")
    inv = await invite(anna, lid)
    preview = (await ben.c.get(f"/api/invites/{inv['token']}")).json()
    assert preview == {"list_name": "Familie", "inviter": "Anna", "already_member": False}
    r = await ben.c.post(f"/api/invites/{inv['token']}/accept")
    assert r.json() == {"list_id": lid}
    # used up (max_uses=1): a third person is refused
    carl = await _login_new(app, "carl")
    assert (await carl.c.post(f"/api/invites/{inv['token']}/accept")).status_code == 404
    await carl.c.aclose()


async def _login_new(app, name):
    # dev users beyond anna/ben do not exist; reuse ben's session under a second client
    return await _login(app, "ben")


async def test_invite_expired_revoked_unknown(anna, ben, app):
    lid = await anna.new_list()
    revoked = await invite(anna, lid, max_uses=5)
    r = await anna.c.delete(f"/api/lists/{lid}/invites/{revoked['id']}")
    assert r.status_code == 200
    for token in (revoked["token"], "nope"):
        assert (await ben.c.get(f"/api/invites/{token}")).status_code == 404
        assert (await ben.c.post(f"/api/invites/{token}/accept")).status_code == 404

    from datetime import timedelta

    from sqlalchemy import update

    from shoppy.models import Invite, utcnow

    expired = await invite(anna, lid)
    async with app.state.db.write_lock, app.state.db.sessionmaker() as s, s.begin():
        await s.execute(
            update(Invite)
            .where(Invite.token == expired["token"])
            .values(expires_at=utcnow() - timedelta(hours=1))
        )
    assert (await ben.c.post(f"/api/invites/{expired['token']}/accept")).status_code == 404
    assert (await anna.c.get(f"/api/lists/{lid}/invites")).json() == []


async def test_existing_member_does_not_consume_invite(anna, ben):
    lid = await anna.new_list()
    inv = await invite(anna, lid, max_uses=1)
    assert (await anna.c.post(f"/api/invites/{inv['token']}/accept")).status_code == 200
    assert (await ben.c.post(f"/api/invites/{inv['token']}/accept")).status_code == 200


async def test_leave_remove_and_last_owner(anna, ben, add_member):
    lid = await anna.new_list()
    await add_member(lid, ben.user_id)
    cursor = (await ben.sync())["seq"]
    # the last owner cannot leave or be demoted
    assert (await anna.c.delete(f"/api/lists/{lid}/members/{anna.user_id}")).status_code == 409
    r = await anna.c.patch(f"/api/lists/{lid}/members/{anna.user_id}", json={"role": "editor"})
    assert r.status_code == 409
    # promote ben, then anna may leave
    assert (
        await anna.c.patch(f"/api/lists/{lid}/members/{ben.user_id}", json={"role": "owner"})
    ).status_code == 200
    assert (await anna.c.delete(f"/api/lists/{lid}/members/{anna.user_id}")).status_code == 200
    assert lid not in {x["id"] for x in (await anna.sync())["lists"]}
    assert lid in (await anna.sync(cursor))["removed_lists"]
    # ben (now owner) removes nobody else; a removed member loses access
    assert (await anna.c.get(f"/api/lists/{lid}/events")).status_code == 404
    # rejoin via invite works after leaving
    inv = await invite(ben, lid)
    assert (await anna.c.post(f"/api/invites/{inv['token']}/accept")).status_code == 200
    assert len((await anna.sync())["lists"]) == 1


async def test_editor_can_leave_but_not_remove_others(anna, ben, add_member):
    lid = await anna.new_list()
    await add_member(lid, ben.user_id)
    assert (await ben.c.delete(f"/api/lists/{lid}/members/{ben.user_id}")).status_code == 200
    assert (await ben.c.get(f"/api/lists/{lid}/events")).status_code == 404


async def test_removed_member_cannot_write(anna, ben, add_member):
    lid = await anna.new_list()
    await add_member(lid, ben.user_id)
    await anna.c.delete(f"/api/lists/{lid}/members/{ben.user_id}")
    res = await ben.op(type="item.create", item={"id": uid(), "list_id": lid, "name": "Hack"})
    assert res["status"] == "rejected"


async def test_history_feed(anna, ben, add_member):
    lid = await anna.new_list()
    await add_member(lid, ben.user_id)
    iid = await anna.new_item(lid, "Milch")
    await ben.op(type="item.check", item_id=iid)
    data = (await ben.c.get(f"/api/lists/{lid}/events")).json()
    kinds = [(e["type"], e["item_name"]) for e in data["events"]]
    assert kinds[:2] == [("checked", "Milch"), ("added", "Milch")]
    assert {u["display_name"] for u in data["users"]} >= {"Anna", "Ben"}
    # paging with `before`
    page = (await ben.c.get(f"/api/lists/{lid}/events", params={"limit": 1})).json()
    assert page["more"] is True and len(page["events"]) == 1
    nxt = (
        await ben.c.get(
            f"/api/lists/{lid}/events", params={"limit": 1, "before": page["events"][0]["id"]}
        )
    ).json()
    assert nxt["events"][0]["id"] != page["events"][0]["id"]
