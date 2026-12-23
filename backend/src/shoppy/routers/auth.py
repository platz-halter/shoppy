from fastapi import APIRouter, Request, Response

from shoppy.auth.sessions import COOKIE, delete_session

router = APIRouter(prefix="/auth")


@router.post("/logout", status_code=204)
async def logout(request: Request) -> Response:
    await delete_session(request.app.state.db, request.cookies.get(COOKIE))
    resp = Response(status_code=204)
    resp.delete_cookie(COOKIE, path="/")
    return resp
