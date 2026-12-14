# VoxBabel — Google Cloud Text-to-Speech Fallback Provider
"""
Fallback TTS provider using Google Cloud Text-to-Speech API.

Not wired to the real API yet: until that is done it returns no audio
(captions still show) instead of a placeholder beep.
"""

import logging

from app.config import settings
from app.providers.base import BaseTTSProvider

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
            logger.debug("Google Cloud credentials not configured; no TTS audio.")
            return b""

        # TODO: call google-cloud-texttospeech client with the configured credentials.
        logger.debug("Google Cloud TTS not wired yet; no TTS audio.")
        return b""
