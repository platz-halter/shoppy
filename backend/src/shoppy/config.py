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

    @model_validator(mode="after")
    def _dev_auth_only_locally(self) -> Settings:
        if self.auth_mode == "dev" and not is_local_url(self.public_url):
            raise ValueError(
                "SHOPPY_AUTH_MODE=dev is only allowed when SHOPPY_PUBLIC_URL points to "
                "localhost, 127.0.0.1, *.localhost or *.test"
            )
        return self

    @property
    def database_url(self) -> str:
        return f"sqlite+aiosqlite:///{self.data_dir / 'shoppy.db'}"

    @property
    def secure_cookies(self) -> bool:
        return self.public_url.startswith("https://")


@lru_cache
def get_settings() -> Settings:
    return Settings()
