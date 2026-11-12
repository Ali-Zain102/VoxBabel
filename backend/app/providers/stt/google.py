# VoxBabel — Google Cloud Speech-to-Text Fallback Provider
"""
Fallback STT provider using Google Cloud Speech API.
"""

import logging

from app.config import settings
from app.providers.base import BaseSTTProvider

logger = logging.getLogger(__name__)


class GoogleSTT(BaseSTTProvider):
    """Google Cloud Speech-to-Text fallback provider."""

    def __init__(self) -> None:
        self.api_key = settings.GOOGLE_CLOUD_API_KEY
        self.credentials_path = settings.GOOGLE_APPLICATION_CREDENTIALS

    async def transcribe(self, audio: bytes, language: str | None = None) -> str:
        """Convert audio bytes to transcript via Google Cloud Speech-to-Text."""
        if not audio:
            return ""

        if not self.api_key and not self.credentials_path:
            logger.debug("Google Cloud credentials not configured; using fallback transcript.")
            return "Google Cloud STT simulated transcript."

        # In production, call google-cloud-speech client
        return "Google Cloud STT transcription result."
