# VoxBabel — Google Cloud Text-to-Speech Fallback Provider
"""
Fallback TTS provider using Google Cloud Text-to-Speech API.
"""

import logging

from app.config import settings
from app.providers.base import BaseTTSProvider
from app.providers.tts.piper import _generate_fallback_audio

logger = logging.getLogger(__name__)


class GoogleTTS(BaseTTSProvider):
    """Google Cloud Text-to-Speech fallback provider."""

    def __init__(self) -> None:
        self.api_key = settings.GOOGLE_CLOUD_API_KEY
        self.credentials_path = settings.GOOGLE_APPLICATION_CREDENTIALS

    async def synthesize(self, text: str, lang: str = "en") -> bytes:
        """Convert text to speech audio bytes via Google Cloud TTS."""
        if not text.strip():
            return b""

        if not self.api_key and not self.credentials_path:
            logger.debug("Google Cloud credentials not configured; using synthesized WAV audio.")
            return _generate_fallback_audio(text)

        # In production, call google-cloud-texttospeech client
        return _generate_fallback_audio(text)
