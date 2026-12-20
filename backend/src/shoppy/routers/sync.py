from fastapi import APIRouter, Depends, Request

from shoppy import schemas as sc
from shoppy.auth.deps import current_user
from shoppy.models import User
from shoppy.sync.changes import build_sync
from shoppy.sync.ops import apply_ops

router = APIRouter()


@router.post("/ops", response_model=sc.OpsResponse)
async def post_ops(
    body: sc.OpsRequest, request: Request, user: User = Depends(current_user)
) -> sc.OpsResponse:
    results, _affected, seq = await apply_ops(request.app.state.db, user, body.ops)
    if any(r.status == "applied" for r in results):
        request.app.state.broadcaster.notify()
    return sc.OpsResponse(results=results, seq=seq)


@router.get("/sync", response_model=sc.SyncResponse)
async def get_sync(request: Request, since: int = 0, user: User = Depends(current_user)) -> dict:
    async with request.app.state.db.sessionmaker() as s:
        return await build_sync(s, user.id, since)
