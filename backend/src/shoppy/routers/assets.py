"""Store logo overrides: the user can drop their own files into /data/store-logos/<slug>.<ext>.

No trademarked logos ship with shoppy; without a file the UI shows a colored monogram badge.
"""

import re

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse

from shoppy.auth.deps import current_user
from shoppy.models import User

router = APIRouter(prefix="/store-logos")

_SLUG = re.compile(r"^[a-z0-9_-]{1,50}$")
_TYPES = {"svg": "image/svg+xml", "png": "image/png", "webp": "image/webp"}


def _find(request: Request, slug: str):
    if not _SLUG.match(slug):
        return None
    folder = request.app.state.settings.data_dir / "store-logos"
    for ext in _TYPES:
        path = folder / f"{slug}.{ext}"
        if path.is_file():
            return path
    return None


@router.get("")
async def list_logos(request: Request, _user: User = Depends(current_user)) -> dict:
    """Slugs that have a logo file, so the client never requests logos that do not exist."""
    folder = request.app.state.settings.data_dir / "store-logos"
    slugs = sorted(
        {p.stem for p in folder.glob("*") if p.suffix[1:] in _TYPES and _SLUG.match(p.stem)}
        if folder.is_dir()
        else []
    )
    return {"slugs": slugs}


@router.get("/{slug}")
async def get_logo(slug: str, request: Request, _user: User = Depends(current_user)):
    path = _find(request, slug)
    if path is None:
        raise HTTPException(status_code=404, detail="No logo")
    return FileResponse(
        path,
        media_type=_TYPES[path.suffix[1:]],
        headers={
            "Cache-Control": "private, max-age=3600",
            # An SVG opened directly must not be able to run scripts.
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
            "X-Content-Type-Options": "nosniff",
        },
    )
