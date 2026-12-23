from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="SHOPPY_", env_file=".env", extra="ignore")

    auth_mode: str = "oidc"  # "oidc" | "dev"
    public_url: str = "http://localhost:8000"
    data_dir: Path = Path("/data")
    static_dir: Path = Path("static")
    session_secret: str = ""

    oidc_issuer: str = ""
    oidc_client_id: str = ""
    oidc_client_secret: str = ""

    @property
    def database_url(self) -> str:
        return f"sqlite+aiosqlite:///{self.data_dir / 'shoppy.db'}"


@lru_cache
def get_settings() -> Settings:
    return Settings()
