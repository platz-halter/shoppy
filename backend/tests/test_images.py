import io

from conftest import uid
from PIL import Image


def make_jpeg(size=(3000, 2000), exif_gps=True, orientation=1) -> bytes:
    img = Image.new("RGB", size, (200, 30, 30))
    exif = Image.Exif()
    if exif_gps:
        exif[0x010F] = "TestCam"  # Make
        exif[0x0112] = orientation
        exif.get_ifd(0x8825)[1] = "N"  # GPS latitude ref
        exif.get_ifd(0x8825)[2] = (52.0, 31.0, 0.0)
    out = io.BytesIO()
    img.save(out, format="JPEG", exif=exif)
    return out.getvalue()


async def upload(api, item_id, data, image_id=None, name="p.jpg", ctype="image/jpeg"):
    image_id = image_id or uid()
    r = await api.c.post(
        f"/api/items/{item_id}/images",
        data={"id": image_id},
        files={"file": (name, data, ctype)},
    )
    return image_id, r


async def test_upload_strips_exif_resizes_and_serves(anna, app):
    lid = await anna.new_list()
    iid = await anna.new_item(lid)
    raw = make_jpeg()
    assert b"TestCam" in raw
    image_id, r = await upload(anna, iid, raw)
    assert r.status_code == 201, r.text
    assert r.json()["id"] == image_id and max(r.json()["width"], r.json()["height"]) == 1600

    full = await anna.c.get(f"/api/images/{image_id}")
    assert full.status_code == 200 and full.headers["content-type"] == "image/webp"
    assert "immutable" in full.headers["cache-control"]
    img = Image.open(io.BytesIO(full.content))
    assert img.format == "WEBP" and max(img.size) == 1600
    assert not img.getexif() and b"TestCam" not in full.content and b"EXIF" not in full.content
    thumb = Image.open(io.BytesIO((await anna.c.get(f"/api/images/{image_id}/thumb")).content))
    assert max(thumb.size) == 256

    # appears in sync
    assert [i["id"] for i in (await anna.sync())["images"]] == [image_id]


async def test_orientation_is_applied(anna):
    lid = await anna.new_list()
    iid = await anna.new_item(lid)
    _, r = await upload(anna, iid, make_jpeg(size=(400, 200), orientation=6))  # rotate 90
    assert (r.json()["width"], r.json()["height"]) == (200, 400)


async def test_oversize_and_non_image_rejected(anna):
    lid = await anna.new_list()
    iid = await anna.new_item(lid)
    _, r = await upload(anna, iid, b"\0" * (10 * 1024 * 1024 + 10))
    assert r.status_code == 413
    _, r = await upload(anna, iid, b"<script>alert(1)</script>", name="x.jpg")
    assert r.status_code == 400
    _, r = await upload(anna, iid, b"GIF89a-not-really", name="x.gif", ctype="image/gif")
    assert r.status_code == 400
    assert (await anna.sync())["images"] == []


async def test_non_member_gets_404_everywhere(anna, ben):
    lid = await anna.new_list()
    iid = await anna.new_item(lid)
    image_id, r = await upload(anna, iid, make_jpeg(size=(50, 50)))
    assert r.status_code == 201
    _, r = await upload(ben, iid, make_jpeg(size=(50, 50)))
    assert r.status_code == 404
    assert (await ben.c.get(f"/api/images/{image_id}")).status_code == 404
    assert (await ben.c.get(f"/api/images/{image_id}/thumb")).status_code == 404
    assert (await ben.c.delete(f"/api/images/{image_id}")).status_code == 404


async def test_member_can_see_and_delete_and_removed_member_loses_access(
    anna, ben, add_member, remove_member
):
    lid = await anna.new_list()
    iid = await anna.new_item(lid)
    image_id, _ = await upload(anna, iid, make_jpeg(size=(50, 50)))
    await add_member(lid, ben.user_id)
    assert (await ben.c.get(f"/api/images/{image_id}")).status_code == 200
    await remove_member(lid, ben.user_id)
    assert (await ben.c.get(f"/api/images/{image_id}")).status_code == 404
    await add_member(lid, ben.user_id)
    cursor = (await anna.sync())["seq"]
    assert (await ben.c.delete(f"/api/images/{image_id}")).status_code == 200
    assert (await anna.c.get(f"/api/images/{image_id}")).status_code == 404
    synced = (await anna.sync(cursor))["images"]
    assert synced[0]["deleted_at"] is not None  # tombstone reaches other devices


async def test_upload_is_idempotent_on_client_id(anna, ben):
    lid = await anna.new_list()
    iid = await anna.new_item(lid)
    data = make_jpeg(size=(60, 60))
    image_id, r1 = await upload(anna, iid, data)
    _, r2 = await upload(anna, iid, data, image_id=image_id)
    assert r1.status_code == 201 and r2.status_code == 201
    assert len((await anna.sync())["images"]) == 1
    # someone else cannot claim the same id
    other = await ben.new_list()
    oi = await ben.new_item(other)
    _, r3 = await upload(ben, oi, data, image_id=image_id)
    assert r3.status_code == 409


async def test_limit_per_item_and_bad_id(anna):
    lid = await anna.new_list()
    iid = await anna.new_item(lid)
    data = make_jpeg(size=(20, 20), exif_gps=False)
    for _ in range(10):
        assert (await upload(anna, iid, data))[1].status_code == 201
    assert (await upload(anna, iid, data))[1].status_code == 409
    assert (await upload(anna, iid, data, image_id="../etc/passwd"))[1].status_code == 422


async def test_decompression_bomb_rejected(anna):
    lid = await anna.new_list()
    iid = await anna.new_item(lid)
    out = io.BytesIO()
    Image.new("1", (9000, 9000)).save(out, format="PNG")  # 81 MP, tiny file
    _, r = await upload(anna, iid, out.getvalue(), name="b.png", ctype="image/png")
    assert r.status_code == 400
