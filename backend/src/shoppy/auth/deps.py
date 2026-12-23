from fastapi import HTTPException, Request

from shoppy.auth.sessions import COOKIE, user_for_token
from shoppy.models import User


async def current_user(request: Request) -> User:
    user = await user_for_token(
        request.app.state.db, request.cookies.get(COOKIE), request.app.state.settings.session_days
    )
    if user is None:
        raise HTTPException(status_code=401, detail="Not authenticated")
    return user
