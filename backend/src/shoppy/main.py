import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import APIRouter, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from shoppy.auth import dev, oidc
from shoppy.config import Settings, get_settings
from shoppy.db import Database
from shoppy.migrate import run_migrations
from shoppy.routers import assets, auth, images, me, sharing, sync, ws
from shoppy.seed import seed
from shoppy.sync.broadcaster import Broadcaster

api = APIRouter(prefix="/api")
api.include_router(dev.router)
api.include_router(oidc.router)
api.include_router(auth.router)
api.include_router(me.router)
api.include_router(sync.router)
api.include_router(ws.router)
api.include_router(assets.router)
api.include_router(sharing.router)
api.include_router(images.router)


@api.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@api.api_route(
    "/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"], include_in_schema=False
)
async def api_not_found(path: str) -> None:
    raise HTTPException(status_code=404, detail="Not found")


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings: Settings = app.state.settings
    settings.check_oidc()
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    await asyncio.to_thread(run_migrations, settings.database_url)
    app.state.db = Database(settings.database_url)
    app.state.broadcaster = Broadcaster()
    await seed(app.state.db, settings)
    if settings.auth_mode == "dev":
        print("WARNING: SHOPPY_AUTH_MODE=dev is active - anyone can log in as a fake user.")
    yield
    await app.state.db.dispose()


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    app = FastAPI(
        title="shoppy", docs_url="/api/docs", openapi_url="/api/openapi.json", lifespan=lifespan
    )
    app.state.settings = settings

    @app.middleware("http")
    async def require_csrf_header(request: Request, call_next):
        # Simple CSRF defence together with SameSite=Lax cookies: state-changing API calls
        # must carry a custom header, which cross-site forms cannot send.
        if (
            request.url.path.startswith("/api/")
            and request.method not in ("GET", "HEAD", "OPTIONS")
            and request.headers.get("x-shoppy") != "1"
        ):
            return JSONResponse({"detail": "Missing X-Shoppy header"}, status_code=403)
        return await call_next(request)

    if settings.auth_mode == "oidc":
        oidc.install(app, settings)
    app.include_router(api)
    _mount_frontend(app, settings.static_dir)
    return app


class _ImmutableAssets(StaticFiles):
    """Vite fingerprints everything under /_app/immutable, so it can be cached forever."""

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        if path.startswith("immutable/") and response.status_code == 200:
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        return response


def _mount_frontend(app: FastAPI, static_dir: Path) -> None:
    """Serve the built SPA; unknown non-API paths fall back to index.html."""
    index = static_dir / "index.html"
    if not index.is_file():
        return
    root = static_dir.resolve()

    @app.get("/{path:path}", include_in_schema=False)
    async def spa(path: str) -> FileResponse:
        candidate = (root / path).resolve()
        # The shell, service worker and manifest must always be revalidated, otherwise an old
        # service worker could keep serving an old app. Hashed /_app assets are immutable.
        revalidate = {"Cache-Control": "no-cache"}
        if path and candidate.is_file() and candidate.is_relative_to(root):
            return FileResponse(candidate, headers=revalidate)
        return FileResponse(index, headers=revalidate)

    app.mount(
        "/_app", _ImmutableAssets(directory=root / "_app", check_dir=False), name="app-assets"
    )


app = create_app()
