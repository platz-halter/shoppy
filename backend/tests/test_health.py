import httpx
import pytest

from shoppy.config import Settings
from shoppy.main import create_app


def client(app) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


async def test_health():
    async with client(create_app(Settings(static_dir="/nonexistent"))) as c:
        r = await c.get("/api/health")
    assert r.status_code == 200 and r.json() == {"status": "ok"}


@pytest.fixture
def static(tmp_path):
    (tmp_path / "index.html").write_text("<html>spa</html>")
    (tmp_path / "robots.txt").write_text("x")
    return tmp_path


async def test_spa_fallback_and_api_404(static):
    async with client(create_app(Settings(static_dir=static))) as c:
        assert (await c.get("/lists/abc")).text == "<html>spa</html>"
        assert (await c.get("/robots.txt")).text == "x"
        assert (await c.get("/api/nope")).status_code == 404
        # path traversal must not escape the static dir
        assert (await c.get("/..%2f..%2fetc/passwd")).text == "<html>spa</html>"
