# VoxBabel — Language Identification Provider
"""
Language Identification using fast-langdetect / fastText lid.176 with Unicode script heuristic fallback.
Detects ISO 639-1 code (e.g. 'en', 'ur', 'zh', 'ar', 'es').
"""

import logging
import re

from app.providers.base import BaseLIDProvider

logger = logging.getLogger(__name__)


class FastTextLID(BaseLIDProvider):
    """Fast language identification provider."""

    def __init__(self) -> None:
        self._initialized = False

    async def detect(self, text: str) -> str:
        """Detect language of text, return ISO 639-1 code.

        Handles Urdu, Arabic, Chinese, Spanish, English.
        """
        cleaned = text.strip()
        if not cleaned:
            return "en"

        # 1. First check via fast-langdetect if available
        try:
            from fast_langdetect import detect

            result = detect(cleaned)
            if result and isinstance(result, dict) and "lang" in result:
                lang = result["lang"].lower()
                # Normalize language code to 2-letter ISO
                if lang in {"ur", "en", "zh", "ar", "es"}:
                    return lang
        except Exception as lid_err:
            logger.debug("fast-langdetect check failed: %s", lid_err)

        # 2. Heuristic Unicode script detection fallback
        # Arabic / Urdu script range: U+0600–U+06FF
        if re.search(r"[\u0600-\u06FF]", cleaned):
            # Characteristic Urdu letters: ے, ٹ, ڈ, ڑ, ں, ہ
            if re.search(r"[ٹڈڑںےہ]", cleaned):
                return "ur"
            return "ar"

        # CJK unified ideographs (Chinese)
        if re.search(r"[\u4e00-\u9fff]", cleaned):
            return "zh"

        # Spanish accents / inverted punctuation: á, é, í, ó, ú, ñ, ¿, ¡
        if re.search(r"[áéíóúüñ¿¡]", cleaned, re.IGNORECASE):
            return "es"

        # Default standard Latin to English
        return "en"
