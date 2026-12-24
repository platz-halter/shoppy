import httpx


async def test_auth_config_is_public(app):
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as c:
        cfg = (await c.get("/api/auth/config")).json()
        assert cfg["mode"] == "dev" and cfg["version"]  # version feeds the settings page


async def test_logo_listing_and_serving(app, anna):
    folder = app.state.settings.data_dir / "store-logos"
    assert (await anna.c.get("/api/store-logos")).json() == {"slugs": []}
    folder.mkdir()
    (folder / "rewe.svg").write_text("<svg xmlns='http://www.w3.org/2000/svg'/>")
    (folder / "dm.png").write_bytes(b"\x89PNG")
    (folder / "notes.txt").write_text("ignored")
    assert (await anna.c.get("/api/store-logos")).json() == {"slugs": ["dm", "rewe"]}

    r = await anna.c.get("/api/store-logos/rewe")
    assert r.status_code == 200 and r.headers["content-type"] == "image/svg+xml"
    assert "sandbox" in r.headers["content-security-policy"]
    assert (await anna.c.get("/api/store-logos/dm")).headers["content-type"] == "image/png"
    assert (await anna.c.get("/api/store-logos/aldi")).status_code == 404


async def test_logo_slug_cannot_escape_the_folder(app, anna):
    (app.state.settings.data_dir / "secret.svg").write_text("<svg/>")
    for bad in ("..%2fsecret", "../secret", "a.b", "REWE"):
        assert (await anna.c.get(f"/api/store-logos/{bad}")).status_code == 404


async def test_logos_need_a_session(app):
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as c:
        assert (await c.get("/api/store-logos")).status_code == 401
