from conftest import uid


async def test_since_returns_only_newer_rows(anna):
    list_id = await anna.new_list()
    await anna.new_item(list_id, "Milch")
    cursor = (await anna.sync())["seq"]
    assert (await anna.sync(cursor))["items"] == []
    await anna.new_item(list_id, "Brot")
    data = await anna.sync(cursor)
    assert [i["name"] for i in data["items"]] == ["Brot"]
    assert data["seq"] > cursor and data["categories"] == [] and data["lists"] == []


async def test_deletes_are_tombstones(anna):
    list_id = await anna.new_list()
    item_id = await anna.new_item(list_id)
    cursor = (await anna.sync())["seq"]
    await anna.op(type="item.delete", item_id=item_id)
    gone = (await anna.sync(cursor))["items"]
    assert len(gone) == 1 and gone[0]["id"] == item_id and gone[0]["deleted_at"] is not None


async def test_deleted_list_is_a_tombstone_for_members(anna, ben, add_member):
    list_id = await anna.new_list()
    await add_member(list_id, ben.user_id)
    cursor = (await ben.sync())["seq"]
    await anna.op(type="list.delete", list_id=list_id)
    lists = (await ben.sync(cursor))["lists"]
    assert lists[0]["id"] == list_id and lists[0]["deleted_at"] is not None
    # and further writes to it are refused
    res = await ben.op(type="item.create", item={"id": uid(), "list_id": list_id, "name": "X"})
    assert res["status"] == "rejected"


async def test_removed_member_gets_removed_lists_and_no_more_data(
    anna, ben, add_member, remove_member
):
    list_id = await anna.new_list()
    await add_member(list_id, ben.user_id)
    await anna.new_item(list_id, "Milch")
    cursor = (await ben.sync())["seq"]
    await remove_member(list_id, ben.user_id)
    await anna.new_item(list_id, "Brot")
    data = await ben.sync(cursor)
    assert data["removed_lists"] == [list_id]
    assert data["items"] == [] and data["lists"] == []
    assert (await ben.sync())["items"] == []  # fresh sync from scratch: nothing either


async def test_joining_a_list_delivers_its_full_state_despite_old_seqs(anna, ben, add_member):
    """A user with an existing cursor joins a list whose rows all have older seq values."""
    # Ben has his own list and a cursor.
    await ben.new_list("Bens Liste")
    # Anna builds up a list long before Ben joins.
    list_id = await anna.new_list("Familie")
    milch = await anna.new_item(list_id, "Milch")
    await anna.new_item(list_id, "Brot")
    await anna.op(type="item.check", item_id=milch)
    gone = await anna.new_item(list_id, "Altlast")
    await anna.op(type="item.delete", item_id=gone)
    ben_cursor = (await ben.sync())["seq"]
    assert ben_cursor > 0

    await add_member(list_id, ben.user_id)

    data = await ben.sync(ben_cursor)
    assert [lst["id"] for lst in data["lists"]] == [list_id]
    assert sorted(i["name"] for i in data["items"]) == ["Brot", "Milch"]  # old seqs, still sent
    assert {u["username"] for u in data["users"]} >= {"anna", "ben"}
    assert {m["user_id"] for m in data["members"]} == {anna.user_id, ben.user_id}

    # The next incremental sync does not resend the whole list.
    assert (await ben.sync(data["seq"]))["items"] == []


async def test_users_only_see_their_own_lists(anna, ben):
    await anna.new_list("Anna privat")
    await ben.new_list("Ben privat")
    assert [lst["name"] for lst in (await anna.sync())["lists"]] == ["Anna privat"]
    assert [lst["name"] for lst in (await ben.sync())["lists"]] == ["Ben privat"]


async def test_list_scoped_categories_and_stores_are_private_to_members(anna, ben):
    list_id = await anna.new_list()
    cat_id, store_id = uid(), uid()
    assert (
        await anna.op(
            type="category.upsert",
            category={
                "id": cat_id,
                "list_id": list_id,
                "name_de": "Eigene",
                "icon": "star",
                "color": "#123456",
            },
        )
    )["status"] == "applied"
    assert (
        await anna.op(
            type="store.upsert",
            store={
                "id": store_id,
                "list_id": list_id,
                "name": "Lokal",
                "monogram": "L",
                "bg_color": "#111111",
            },
        )
    )["status"] == "applied"
    assert cat_id in {c["id"] for c in (await anna.sync())["categories"]}
    assert store_id in {s["id"] for s in (await anna.sync())["stores"]}
    assert cat_id not in {c["id"] for c in (await ben.sync())["categories"]}
    assert store_id not in {s["id"] for s in (await ben.sync())["stores"]}
    # tombstone on delete
    await anna.op(type="category.delete", category_id=cat_id)
    cats = {c["id"]: c for c in (await anna.sync())["categories"]}
    assert cats[cat_id]["deleted_at"] is not None


async def test_global_defaults_are_read_only(anna):
    data = await anna.sync()
    global_cat = data["categories"][0]["id"]
    assert (await anna.op(type="category.delete", category_id=global_cat))["error"] == "forbidden"
