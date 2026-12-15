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
        self.api_keys = settings.groq_api_keys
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

        if not self.api_keys:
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

        client = self._get_client()
        for i, key in enumerate(self.api_keys, 1):
            try:
                resp = await client.post(
                    "https://api.groq.com/openai/v1/audio/transcriptions",
                    headers={"Authorization": f"Bearer {key}"},
                    files={"file": (f"audio.{ext}", audio, mime)},
                    data=data,
                )
                if resp.status_code == 200:
                    return resp.json().get("text", "").strip()
                logger.warning("Groq STT key %s error %s, trying next key", i, resp.status_code)
            except Exception as exc:
                logger.warning("Groq STT key %s failed (%s), trying next key", i, exc)
        logger.warning("All Groq keys failed; using local Whisper.")

        return await self._get_fallback().transcribe(audio, language=language)
