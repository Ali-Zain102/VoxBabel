# VoxBabel — Groq Whisper Cloud STT Provider
"""
Ultra-fast, high-accuracy Speech-to-Text provider using Groq's
whisper-large-v3-turbo endpoint (~200-400ms latency, strong noise & accent handling).
Falls back to local WhisperSTT if GROQ_API_KEY is not configured.
"""

import logging
import time

import httpx

from app.config import settings
from app.core.vad import SimpleVAD
from app.providers.base import BaseSTTProvider
from app.providers.stt.whisper import WhisperSTT, _is_junk_transcript

logger = logging.getLogger(__name__)

_CONTAINER_MAGIC = (b"RIFF", b"\x1a\x45\xdf\xa3", b"OggS", b"fLaC", b"ID3")


def _parse_retry_after(raw_value: str | None, default: float = 60.0) -> float:
    """Parse numeric Retry-After header seconds, clamped to a safe cooldown window."""
    if not raw_value:
        return default
    try:
        seconds = float(raw_value)
    except ValueError:
        return default
    return max(5.0, min(seconds, 600.0))


class GroqSTT(BaseSTTProvider):
    """Groq Cloud Whisper STT provider with VAD pre-filter, cooldown, and Whisper fallback."""

    def __init__(self) -> None:
        self.api_key = settings.GROQ_API_KEY
        self.model = settings.GROQ_STT_MODEL
        self._client: httpx.AsyncClient | None = None
        self._fallback: WhisperSTT | None = None
        self._vad = SimpleVAD()
        self._cooldown_until: float = 0.0

    def _get_client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(timeout=8.0)
        return self._client

    def _get_fallback(self) -> WhisperSTT:
        if self._fallback is None:
            self._fallback = WhisperSTT(model_size=settings.WHISPER_MODEL_SIZE)
        return self._fallback

    async def transcribe(
        self,
        audio: bytes,
        language: str | None = None,
        initial_prompt: str | None = None,
    ) -> str:
        """Transcribe audio bytes via Groq whisper-large-v3-turbo."""
        if not audio or len(audio) < 100:
            return ""

        # Skip raw PCM silence locally before burning cloud STT quota or fallback compute
        if not audio.startswith(_CONTAINER_MAGIC) and not self._vad.is_speech(audio):
            return ""

        clean_lang = language.strip().lower() if language else None
        if clean_lang == "auto":
            clean_lang = None

        if not self.api_key or time.monotonic() < self._cooldown_until:
            return await self._get_fallback().transcribe(
                audio, language=clean_lang, initial_prompt=initial_prompt
            )

        ext = "wav" if audio.startswith(b"RIFF") else "webm"
        mime = "audio/wav" if ext == "wav" else "audio/webm"
        data: dict[str, str] = {
            "model": self.model,
            "response_format": "json",
            "temperature": "0",
        }
        if clean_lang:
            data["language"] = clean_lang
        if initial_prompt:
            data["prompt"] = initial_prompt

        try:
            client = self._get_client()
            resp = await client.post(
                "https://api.groq.com/openai/v1/audio/transcriptions",
                headers={"Authorization": f"Bearer {self.api_key}"},
                files={"file": (f"audio.{ext}", audio, mime)},
                data=data,
            )
            if resp.status_code == 200:
                text = resp.json().get("text", "").strip()
                return "" if _is_junk_transcript(text) else text
            if resp.status_code == 429:
                wait = _parse_retry_after(resp.headers.get("retry-after"), default=60.0)
                self._cooldown_until = time.monotonic() + wait
                logger.warning("Groq STT rate-limited (429); using local Whisper for %.0fs.", wait)
            elif resp.status_code in (401, 402, 403):
                self._cooldown_until = time.monotonic() + 300.0
                logger.warning(
                    "Groq STT auth/quota error (%s); using local Whisper for 300s.",
                    resp.status_code,
                )
            else:
                logger.warning("Groq STT error %s: %s", resp.status_code, resp.text[:200])
        except Exception as exc:
            logger.warning("Groq STT request failed (%s); using local Whisper.", exc)

        return await self._get_fallback().transcribe(
            audio, language=clean_lang, initial_prompt=initial_prompt
        )
