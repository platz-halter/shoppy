import hashlib
import secrets
from datetime import timedelta

from shoppy.db import Database
from shoppy.models import Session, User, utcnow

COOKIE = "shoppy_session"


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


async def create_session(db: Database, user_id: str, days: int, user_agent: str | None) -> str:
    token = secrets.token_urlsafe(32)
    async with db.write_lock, db.sessionmaker() as s, s.begin():
        s.add(
            Session(
                id=_hash(token), user_id=user_id, expires_at=utcnow() + timedelta(days=days),
                user_agent=(user_agent or "")[:255],
            )
        )  # fmt: skip
        user = await s.get(User, user_id)
        if user is not None:
            user.last_login_at = utcnow()  # makes the user findable in the share picker
    return token


async def user_for_token(db: Database, token: str | None, days: int) -> User | None:
    """Resolve a cookie token to a user; rolls the expiry forward at most about once a day."""
    if not token:
        return None
    async with db.sessionmaker() as s:
        sess = await s.get(Session, _hash(token))
        if sess is None or sess.expires_at <= utcnow():
            return None
        user = await s.get(User, sess.user_id)
        needs_roll = sess.expires_at - utcnow() < timedelta(days=days) - timedelta(days=1)
    if needs_roll:
        await _roll(db, token, days)
    return user


async def _roll(db: Database, token: str, days: int) -> None:
    async with db.write_lock, db.sessionmaker() as s, s.begin():
        sess: Session | None = await s.get(Session, _hash(token))
        if sess is not None:
            sess.expires_at = utcnow() + timedelta(days=days)


async def delete_session(db: Database, token: str | None) -> None:
    if not token:
        return
    async with db.write_lock, db.sessionmaker() as s, s.begin():
        sess: Session | None = await s.get(Session, _hash(token))
        if sess is not None:
            await s.delete(sess)
