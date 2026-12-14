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

    async def detect(self, text: str, whisper_lang: str | None = None) -> str:
        """Detect language of text, return ISO 639-1 code.

        Prefers Unicode script & Whisper audio detection over short-text fastText
        so Urdu/Roman-Urdu is not misclassified as Spanish.
        """
        cleaned = text.strip()
        if not cleaned:
            return whisper_lang or "en"

        # 1. Trust explicit Unicode scripts immediately
        if re.search(r"[\u0600-\u06FF]", cleaned):
            if re.search(r"[ٹڈڑںےہ]", cleaned) or whisper_lang == "ur":
                return "ur"
            return "ar"

        if re.search(r"[\u4e00-\u9fff]", cleaned):
            return "zh"

        # 2. Trust Whisper's audio-based language detection when available
        if whisper_lang and whisper_lang.lower() in {"ur", "en", "zh", "ar", "es", "ko", "ja"}:
            return whisper_lang.lower()

        # 3. fast-langdetect restricted so short Latin text doesn't falsely trigger Spanish
        try:
            from fast_langdetect import detect

            result = detect(cleaned)
            if result and isinstance(result, dict) and "lang" in result:
                lang = result["lang"].lower()
                if lang in {"ur", "en", "zh", "ar"}:
                    return lang
                if lang == "es" and re.search(r"[áéíóúüñ¿¡]", cleaned, re.IGNORECASE):
                    return "es"
        except Exception as lid_err:
            logger.debug("fast-langdetect check failed: %s", lid_err)

        if re.search(r"[áéíóúüñ¿¡]", cleaned, re.IGNORECASE):
            return "es"

        return "en"
