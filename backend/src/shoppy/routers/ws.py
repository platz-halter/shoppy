from urllib.parse import urlparse

from fastapi import APIRouter, WebSocket

router = APIRouter()


def _origin_allowed(ws: WebSocket) -> bool:
    """Browsers always send Origin on WebSocket handshakes; it must match this site."""
    origin = ws.headers.get("origin")
    if origin is None:
        return True  # non-browser client; the session cookie is still required
    allowed = {urlparse(ws.app.state.settings.public_url).netloc, ws.headers.get("host", "")}
    return urlparse(origin).netloc in allowed


@router.websocket("/ws")
async def ws_endpoint(ws: WebSocket, since: int = 0) -> None:
    if not _origin_allowed(ws):
        await ws.accept()  # accept first so the client can read the close code
        await ws.close(code=4403)
        return
    app = ws.app
    await app.state.broadcaster.serve(ws, app.state.db, app.state.settings.session_days, since)
