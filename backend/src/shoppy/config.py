from functools import lru_cache
from pathlib import Path
from typing import Literal
from urllib.parse import urlparse

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "[::1]"}


def is_local_url(url: str) -> bool:
    host = urlparse(url).hostname or ""
    return host in LOCAL_HOSTS or host.endswith((".localhost", ".test"))


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="SHOPPY_", env_file=".env", extra="ignore")

    auth_mode: Literal["oidc", "dev"] = "oidc"
    public_url: str = "http://localhost:8000"
    data_dir: Path = Path("/data")
    static_dir: Path = Path("static")
    session_secret: str = ""
    session_days: int = 60

    oidc_issuer: str = ""
    oidc_client_id: str = ""
    oidc_client_secret: str = ""
    # Docker/Portainer secrets: a *_FILE path overrides the plain value.
    session_secret_file: Path | None = None
    oidc_client_secret_file: Path | None = None

    @model_validator(mode="after")
    def _read_secret_files(self) -> Settings:
        for name in ("session_secret", "oidc_client_secret"):
            path: Path | None = getattr(self, f"{name}_file")
            if path is not None:
                try:
                    setattr(self, name, path.read_text().strip())
                except OSError as e:
                    raise ValueError(f"SHOPPY_{name.upper()}_FILE is not readable: {e}") from e
        return self

    @model_validator(mode="after")
    def _dev_auth_only_locally(self) -> Settings:
        if self.auth_mode == "dev" and not is_local_url(self.public_url):
            raise ValueError(
                "SHOPPY_AUTH_MODE=dev is only allowed when SHOPPY_PUBLIC_URL points to "
                "localhost, 127.0.0.1, *.localhost or *.test"
            )
        return self

    def check_oidc(self) -> None:
        """Fail fast at startup with a readable message instead of a broken login later."""
        if self.auth_mode != "oidc":
            return
        problems = []
        for name in ("oidc_issuer", "oidc_client_id", "oidc_client_secret"):
            if not getattr(self, name) or getattr(self, name) == "change-me":
                problems.append(f"SHOPPY_{name.upper()} is not set")
        if len(self.session_secret) < 32 or self.session_secret == "change-me":
            problems.append(
                "SHOPPY_SESSION_SECRET must be a random string of at least 32 characters "
                "(generate one with: openssl rand -hex 32)"
            )
        if not self.public_url.startswith(("https://", "http://")):
            problems.append("SHOPPY_PUBLIC_URL must start with https:// (or http:// for tests)")
        elif not self.secure_cookies and not is_local_url(self.public_url):
            problems.append("SHOPPY_PUBLIC_URL must use https:// (login cookies need it)")
        if problems:
            raise RuntimeError("Invalid shoppy configuration:\n  - " + "\n  - ".join(problems))

    @property
    def redirect_uri(self) -> str:
        return self.public_url.rstrip("/") + "/api/auth/callback"

    @property
    def database_url(self) -> str:
        return f"sqlite+aiosqlite:///{self.data_dir / 'shoppy.db'}"

    @property
    def secure_cookies(self) -> bool:
        return self.public_url.startswith("https://")


@lru_cache
def get_settings() -> Settings:
    return Settings()
