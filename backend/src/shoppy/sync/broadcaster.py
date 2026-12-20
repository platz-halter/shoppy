"""Live updates over WebSocket (docs/PLAN.md section 4).

Design: every connection keeps its own cursor. After any commit the broadcaster only *wakes*
the connections; each one then computes `build_sync(user, since=cursor)` itself. That makes
live updates and catch-up the same code path, membership filtering automatic (including the
full-state-on-join rule and `removed_lists`), and bursts of changes coalesce into one message.

Single process only: the connection registry is in memory (see docs/PLAN.md for scaling notes).
"""

import asyncio
import contextlib
from dataclasses import dataclass, field
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect

from shoppy.auth.sessions import COOKIE, user_for_token
from shoppy.db import Database
from shoppy.sync.changes import build_sync

PING_SECONDS = 25


@dataclass(eq=False)
class Connection:
    user_id: str
    cursor: int
    wake: asyncio.Event = field(default_factory=asyncio.Event)


class Broadcaster:
    def __init__(self) -> None:
        self.connections: set[Connection] = set()

    def notify(self) -> None:
        """Call after a commit. Cheap: just wakes every connection."""
        for c in self.connections:
            c.wake.set()

    async def serve(self, ws: WebSocket, db: Database, session_days: int, since: int) -> None:
        user = await user_for_token(db, ws.cookies.get(COOKIE), session_days)
        await ws.accept()  # accept first so the client can read the close code
        if user is None:
            await ws.close(code=4401)
            return
        # Register BEFORE the catch-up so a commit between the two cannot be missed.
        conn = Connection(user_id=user.id, cursor=since)
        self.connections.add(conn)
        conn.wake.set()  # triggers the catch-up as the very first message
        first = True
        reader = asyncio.create_task(self._drain(ws))
        try:
            while not reader.done():
                wake = asyncio.create_task(conn.wake.wait())
                await asyncio.wait(
                    {wake, reader}, timeout=PING_SECONDS, return_when=asyncio.FIRST_COMPLETED
                )
                if reader.done():
                    wake.cancel()
                    break
                if not wake.done():  # timeout: keep the connection alive
                    wake.cancel()
                    await ws.send_json({"type": "ping"})
                    continue
                conn.wake.clear()
                payload = await self._payload(db, conn)
                if first or _has_changes(payload):
                    await ws.send_json({"type": "changes", **payload})
                    first = False
        except WebSocketDisconnect, RuntimeError:
            pass
        finally:
            self.connections.discard(conn)
            reader.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await reader

    @staticmethod
    async def _drain(ws: WebSocket) -> None:
        """Consume client frames (pongs) and finish when the client disconnects."""
        with contextlib.suppress(WebSocketDisconnect, RuntimeError):
            while True:
                await ws.receive_text()

    @staticmethod
    async def _payload(db: Database, conn: Connection) -> dict[str, Any]:
        async with db.sessionmaker() as s:
            payload = await build_sync(s, conn.user_id, conn.cursor)
        conn.cursor = max(conn.cursor, payload["seq"])
        return payload


def _has_changes(payload: dict[str, Any]) -> bool:
    # `users` is ignored on purpose: it always contains the caller and would make every wake count.
    return any(
        payload[k]
        for k in (
            "lists", "members", "items", "categories", "stores", "images",
            "name_memory", "removed_lists",
        )
    )  # fmt: skip
