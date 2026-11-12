# VoxBabel — Groq Whisper Cloud STT Provider
"""
Ultra-fast, high-accuracy Speech-to-Text provider using Groq's
whisper-large-v3-turbo endpoint (~200-400ms latency, strong noise & accent handling).
Falls back to local WhisperSTT if GROQ_API_KEY is not configured.
"""

import logging

import httpx

from app.config import settings
from app.providers.base import BaseSTTProvider
from app.providers.stt.whisper import WhisperSTT

logger = logging.getLogger(__name__)


class GroqSTT(BaseSTTProvider):
    """Groq Cloud Whisper STT provider with local Whisper fallback."""

    def __init__(self) -> None:
        self.api_key = settings.GROQ_API_KEY
        self.model = settings.GROQ_STT_MODEL
        self._client: httpx.AsyncClient | None = None
        self._fallback: WhisperSTT | None = None

    def _get_client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(timeout=8.0)
        return self._client

    def _get_fallback(self) -> WhisperSTT:
        if self._fallback is None:
            self._fallback = WhisperSTT(model_size=settings.WHISPER_MODEL_SIZE)
        return self._fallback

    async def transcribe(self, audio: bytes, language: str | None = None) -> str:
        """Transcribe audio bytes via Groq whisper-large-v3-turbo."""
        if not audio or len(audio) < 100:
            return ""

        if not self.api_key:
            logger.debug("GROQ_API_KEY not set; falling back to local WhisperSTT.")
            return await self._get_fallback().transcribe(audio, language=language)

        ext = "wav" if audio.startswith(b"RIFF") else "webm"
        mime = "audio/wav" if ext == "wav" else "audio/webm"
        data: dict[str, str] = {
            "model": self.model,
            "response_format": "json",
            "temperature": "0",
        }
        if language:
            data["language"] = language

        try:
            client = self._get_client()
            resp = await client.post(
                "https://api.groq.com/openai/v1/audio/transcriptions",
                headers={"Authorization": f"Bearer {self.api_key}"},
                files={"file": (f"audio.{ext}", audio, mime)},
                data=data,
            )
            if resp.status_code == 200:
                return resp.json().get("text", "").strip()
            logger.warning("Groq STT error %s: %s", resp.status_code, resp.text[:200])
        except Exception as exc:
            logger.warning("Groq STT request failed (%s); using local Whisper.", exc)

        return await self._get_fallback().transcribe(audio, language=language)
