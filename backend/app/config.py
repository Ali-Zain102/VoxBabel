# VoxBabel Backend — Configuration
"""
Application settings loaded from environment variables.
"""

from typing import Annotated

from pydantic import field_validator
from pydantic_settings import BaseSettings, NoDecode


class Settings(BaseSettings):
    """VoxBabel configuration — reads from .env file."""

    # ── App ──
    APP_NAME: str = "VoxBabel"
    DEBUG: bool = True

    # ── CORS ──
    CORS_ORIGINS: Annotated[list[str], NoDecode] = ["http://localhost:5173"]  # Vite dev server

    @field_validator("CORS_ORIGINS", mode="before")
    @classmethod
    def _parse_cors_origins(cls, value):
        # Accept JSON list (pydantic default) or comma-separated origins from env
        if isinstance(value, str) and not value.strip().startswith("["):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value

    # ── Database ──
    DATABASE_URL: str = "postgresql+asyncpg://postgres:postgres@localhost:5432/voxbabel"

    # ── Provider toggles (local vs cloud) ──
    STT_PROVIDER: str = "whisper"  # "whisper" | "groq" | "google"
    WHISPER_MODEL_SIZE: str = "base"  # "tiny" (fastest) | "base" (balanced) | "small"
    GROQ_API_KEY: str = ""
    GROQ_API_KEY_2: str = ""
    GROQ_API_KEY_3: str = ""
    GROQ_STT_MODEL: str = "whisper-large-v3-turbo"
    MT_PROVIDER: str = "gemini"  # "gemini" | "opus" | "google"
    GEMINI_API_KEY: str = ""
    GEMINI_API_KEY_2: str = ""
    GEMINI_API_KEY_3: str = ""
    GEMINI_MODEL: str = "gemini-3.5-flash-lite"
    TTS_PROVIDER: str = "piper"  # "piper" | "google"

    # ── API Keys (only needed if using cloud providers) ──
    GOOGLE_CLOUD_API_KEY: str = ""
    GOOGLE_APPLICATION_CREDENTIALS: str = ""

    # ── WebRTC TURN Relay (optional, issued to joined clients by backend) ──
    TURN_URL: str = ""
    TURN_USERNAME: str = ""
    TURN_CREDENTIAL: str = ""

    @property
    def groq_api_keys(self) -> list[str]:
        return [k for k in (self.GROQ_API_KEY, self.GROQ_API_KEY_2, self.GROQ_API_KEY_3) if k]

    @property
    def gemini_api_keys(self) -> list[str]:
        return [k for k in (self.GEMINI_API_KEY, self.GEMINI_API_KEY_2, self.GEMINI_API_KEY_3) if k]

    model_config = {"env_file": ".env", "env_file_encoding": "utf-8", "extra": "ignore"}


settings = Settings()
