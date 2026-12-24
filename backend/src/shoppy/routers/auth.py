from importlib.metadata import PackageNotFoundError, version

from fastapi import APIRouter, Request, Response

from shoppy.auth.sessions import COOKIE, delete_session

router = APIRouter(prefix="/auth")


@router.get("/config")
async def auth_config(request: Request) -> dict[str, str]:
    """Public: tells the login screen which sign-in method to offer, plus the app version."""
    try:
        app_version = version("shoppy")
    except PackageNotFoundError:  # running from a source tree without an installed package
        app_version = "dev"
    return {"mode": request.app.state.settings.auth_mode, "version": app_version}


@router.post("/logout", status_code=204)
async def logout(request: Request) -> Response:
    await delete_session(request.app.state.db, request.cookies.get(COOKIE))
    resp = Response(status_code=204)
    resp.delete_cookie(COOKIE, path="/")
    return resp
