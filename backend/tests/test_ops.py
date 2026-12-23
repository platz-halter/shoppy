from conftest import uid


async def test_create_list_and_item_show_up_in_sync(anna):
    list_id = await anna.new_list("Supermarkt")
    item_id = await anna.new_item(list_id, "Käse", quantity="2", brand="Gouda")
    data = await anna.sync()
    assert [lst["name"] for lst in data["lists"]] == ["Supermarkt"]
    assert data["members"][0]["role"] == "owner"
    item = next(i for i in data["items"] if i["id"] == item_id)
    assert item["name"] == "Käse" and item["name_norm"] == "kaese"
    assert item["quantity"] == "2" and item["status"] == "open"
    assert item["created_by"] == item["added_by"] == anna.user_id
    assert {u["username"] for u in data["users"]} == {"anna"}
    # global defaults are delivered on the first sync
    assert len(data["categories"]) == 20 and len(data["stores"]) == 6


async def test_idempotent_replay(anna):
    list_id = await anna.new_list()
    op = {
        "op_id": uid(),
        "type": "item.create",
        "item": {"id": uid(), "list_id": list_id, "name": "Brot"},
    }
    assert (await anna.ops(op))[0]["status"] == "applied"
    seq_after_first = (await anna.sync())["seq"]
    assert (await anna.ops(op))[0]["status"] == "duplicate"
    data = await anna.sync()
    assert data["seq"] == seq_after_first
    assert len([i for i in data["items"] if i["name"] == "Brot"]) == 1


async def test_per_field_last_write_wins(anna, ben, add_member):
    list_id = await anna.new_list()
    await add_member(list_id, ben.user_id)
    item_id = await anna.new_item(list_id, "Milch")
    await anna.op(type="item.update", item_id=item_id, fields={"brand": "Weihenstephan"})
    await ben.op(type="item.update", item_id=item_id, fields={"quantity": "3"})
    item = await anna.item(item_id)
    assert item["brand"] == "Weihenstephan" and item["quantity"] == "3"  # no clobbering
    await ben.op(type="item.update", item_id=item_id, fields={"brand": "Berchtesgadener"})
    assert (await anna.item(item_id))["brand"] == "Berchtesgadener"  # same field: last wins


async def test_update_can_clear_a_field(anna):
    list_id = await anna.new_list()
    item_id = await anna.new_item(list_id, "Milch", brand="X")
    await anna.op(type="item.update", item_id=item_id, fields={"brand": None})
    assert (await anna.item(item_id))["brand"] is None


async def test_duplicate_name_create_returns_alias(anna, ben, add_member):
    list_id = await anna.new_list()
    await add_member(list_id, ben.user_id)
    first = await anna.new_item(list_id, "Milch")
    second_id = uid()
    res = await ben.op(
        type="item.create", item={"id": second_id, "list_id": list_id, "name": "milch"}
    )
    assert res["status"] == "applied" and res["alias"] == {second_id: first}
    items = [i for i in (await anna.sync())["items"] if i["status"] == "open"]
    assert len(items) == 1


async def test_duplicate_create_of_checked_item_readds_it(anna, ben, add_member):
    list_id = await anna.new_list()
    await add_member(list_id, ben.user_id)
    first = await anna.new_item(list_id, "Milch")
    await anna.op(type="item.check", item_id=first)
    res = await ben.op(type="item.create", item={"id": uid(), "list_id": list_id, "name": "Milch"})
    assert res["alias"] is not None
    item = await anna.item(first)
    assert item["status"] == "open" and item["added_by"] == ben.user_id
    assert item["checked_by"] is None and item["created_by"] == anna.user_id


async def test_rename_collision_is_rejected(anna):
    list_id = await anna.new_list()
    await anna.new_item(list_id, "Milch")
    other = await anna.new_item(list_id, "Butter")
    res = await anna.op(type="item.update", item_id=other, fields={"name": "milch"})
    assert res["status"] == "rejected" and res["error"] == "name_exists"
    assert (await anna.item(other))["name"] == "Butter"


async def test_same_name_allowed_again_after_delete(anna):
    list_id = await anna.new_list()
    first = await anna.new_item(list_id, "Milch")
    await anna.op(type="item.delete", item_id=first)
    second = await anna.new_item(list_id, "Milch")
    assert second != first


async def test_check_records_user_and_clears_override(anna, ben, add_member):
    list_id = await anna.new_list()
    await add_member(list_id, ben.user_id)
    item_id = await anna.new_item(list_id, "Milch", quantity="1")
    await anna.op(type="item.override", item_id=item_id, override={"quantity": "3"})
    assert (await anna.item(item_id))["override"] == {"quantity": "3"}

    await ben.op(type="item.check", item_id=item_id)
    item = await anna.item(item_id)
    assert item["status"] == "checked" and item["checked_by"] == ben.user_id
    assert item["override"] is None and item["quantity"] == "1"  # back to saved values


async def test_check_is_idempotent_across_ops(anna):
    list_id = await anna.new_list()
    item_id = await anna.new_item(list_id)
    await anna.op(type="item.check", item_id=item_id)
    seq = (await anna.sync())["seq"]
    assert (await anna.op(type="item.check", item_id=item_id))["status"] == "applied"
    assert (await anna.sync())["seq"] == seq  # no-op: nothing written


async def test_uncheck_restores_override(anna):
    list_id = await anna.new_list()
    item_id = await anna.new_item(list_id)
    await anna.op(type="item.override", item_id=item_id, override={"brand": "Bio"})
    await anna.op(type="item.check", item_id=item_id)
    await anna.op(type="item.uncheck", item_id=item_id)
    item = await anna.item(item_id)
    assert item["status"] == "open" and item["checked_by"] is None
    assert item["override"] == {"brand": "Bio"}


async def test_readd_semantics(anna, ben, add_member):
    list_id = await anna.new_list()
    await add_member(list_id, ben.user_id)
    item_id = await anna.new_item(list_id)
    await anna.op(type="item.check", item_id=item_id)
    await ben.op(type="item.readd", item_id=item_id)
    item = await anna.item(item_id)
    assert item["status"] == "open" and item["added_by"] == ben.user_id
    assert item["checked_by"] is None and item["override"] is None
    assert item["created_by"] == anna.user_id


async def test_override_can_be_cleared(anna):
    list_id = await anna.new_list()
    item_id = await anna.new_item(list_id)
    await anna.op(type="item.override", item_id=item_id, override={"note": "nur Bio"})
    await anna.op(type="item.override", item_id=item_id, override=None)
    assert (await anna.item(item_id))["override"] is None


async def test_non_member_is_rejected(anna, ben):
    list_id = await anna.new_list()
    item_id = await anna.new_item(list_id)
    res = await ben.op(type="item.create", item={"id": uid(), "list_id": list_id, "name": "Brot"})
    assert res == {"op_id": res["op_id"], "status": "rejected", "error": "forbidden", "alias": None}
    for op in (
        {"type": "item.check", "item_id": item_id},
        {"type": "item.delete", "item_id": item_id},
    ):
        assert (await ben.op(**op))["status"] == "rejected"
    assert (await ben.op(type="list.delete", list_id=list_id))["status"] == "rejected"
    assert (await ben.sync())["items"] == []  # and sees nothing of it


async def test_editor_cannot_rename_or_delete_list(anna, ben, add_member):
    list_id = await anna.new_list()
    await add_member(list_id, ben.user_id)
    assert (await ben.op(type="list.update", list_id=list_id, fields={"name": "x"}))[
        "status"
    ] == "rejected"
    assert (await ben.op(type="list.delete", list_id=list_id))["status"] == "rejected"
    assert (await anna.op(type="list.update", list_id=list_id, fields={"name": "Neu"}))[
        "status"
    ] == "applied"


async def test_invalid_references_are_rejected(anna, ben):
    list_id = await anna.new_list()
    other_list = await ben.new_list("Bens Liste")
    own_cat = uid()
    await ben.op(
        type="category.upsert",
        category={
            "id": own_cat,
            "list_id": other_list,
            "name_de": "Geheim",
            "icon": "x",
            "color": "#000",
        },
    )
    res = await anna.op(
        type="item.create",
        item={"id": uid(), "list_id": list_id, "name": "A", "category_id": own_cat},
    )
    assert res["status"] == "rejected" and res["error"] == "invalid_reference"


async def test_unknown_op_type_and_extra_fields_are_422(anna):
    r = await anna.c.post("/api/ops", json={"ops": [{"op_id": "x", "type": "nope"}]})
    assert r.status_code == 422
    r = await anna.c.post(
        "/api/ops",
        json={"ops": [{"op_id": "x", "type": "item.check", "item_id": "y", "evil": 1}]},
    )
    assert r.status_code == 422


async def test_batch_applies_in_order_and_continues_after_rejection(anna):
    list_id, item_id = uid(), uid()
    results = await anna.ops(
        {"op_id": uid(), "type": "list.create", "list": {"id": list_id, "name": "L"}},
        {"op_id": uid(), "type": "item.check", "item_id": "does-not-exist"},
        {
            "op_id": uid(),
            "type": "item.create",
            "item": {"id": item_id, "list_id": list_id, "name": "A"},
        },
        {"op_id": uid(), "type": "item.check", "item_id": item_id},
    )
    assert [r["status"] for r in results] == ["applied", "rejected", "applied", "applied"]
    assert (await anna.item(item_id))["status"] == "checked"


async def test_category_memory_is_synced_to_own_devices(anna):
    list_id = await anna.new_list()
    data = await anna.sync()
    cat = next(c for c in data["categories"] if c["key"] == "milch_kaese")
    await anna.new_item(list_id, "Milch", category_id=cat["id"])
    mem = (await anna.sync())["name_memory"]
    assert mem[0]["name_norm"] == "milch" and mem[0]["category_id"] == cat["id"]


async def test_events_are_written(anna, app):
    from sqlalchemy import select

    from shoppy.models import Event

    list_id = await anna.new_list()
    item_id = await anna.new_item(list_id)
    await anna.op(type="item.override", item_id=item_id, override={"quantity": "3"})
    await anna.op(type="item.check", item_id=item_id)
    async with app.state.db.sessionmaker() as s:
        evs = (await s.scalars(select(Event).where(Event.item_id == item_id))).all()
    types = sorted(e.type for e in evs)
    assert types == ["added", "checked", "override_set"]
    checked = next(e for e in evs if e.type == "checked")
    assert checked.payload == {"override": {"quantity": "3"}} and checked.user_id == anna.user_id


async def test_concurrent_requests_are_serialised(anna):
    import asyncio

    list_id = await anna.new_list()
    attempts = [
        anna.op(type="item.create", item={"id": uid(), "list_id": list_id, "name": "Milch"})
        for _ in range(10)
    ]
    results = await asyncio.gather(*attempts)
    assert all(r["status"] == "applied" for r in results)
    assert len([i for i in (await anna.sync())["items"] if i["name"] == "Milch"]) == 1
    # same op_id sent concurrently (e.g. a client retry racing the original): applied once
    op = {
        "op_id": uid(),
        "type": "item.create",
        "item": {"id": uid(), "list_id": list_id, "name": "Brot"},
    }
    first, second = await asyncio.gather(anna.ops(op), anna.ops(op))
    assert sorted([first[0]["status"], second[0]["status"]]) == ["applied", "duplicate"]
