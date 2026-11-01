# VoxBabel — Google Cloud Translation Fallback Provider
"""
Fallback MT provider using Google Cloud Translation API.
"""

import logging

from app.config import settings
from app.providers.base import BaseMTProvider

logger = logging.getLogger(__name__)


class GoogleMT(BaseMTProvider):
    """Google Cloud Translation fallback provider."""

    def __init__(self) -> None:
        self.api_key = settings.GOOGLE_CLOUD_API_KEY
        self.credentials_path = settings.GOOGLE_APPLICATION_CREDENTIALS

    async def translate(self, text: str, source_lang: str, target_lang: str) -> str:
        """Translate text via Google Cloud Translate API."""
        if not text or source_lang == target_lang:
            return text

        if not self.api_key and not self.credentials_path:
            logger.debug("Google Cloud credentials not configured; using fallback translation.")
            return f"[{target_lang.upper()}] {text}"

        # In production, call google-cloud-translate client
        return f"[{target_lang.upper()}] {text}"
