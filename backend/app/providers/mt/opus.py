# VoxBabel — Machine Translation Provider
"""
Machine Translation provider using HuggingFace OPUS-MT models
(e.g., Helsinki-NLP/opus-mt-en-ur, Helsinki-NLP/opus-mt-en-zh)
with fallback dictionary for local development.
"""

import html
import logging
from typing import Any

import httpx

from app.config import settings
from app.providers.base import BaseMTProvider

logger = logging.getLogger(__name__)

# Common phrase lookup for quick offline demo / testing
SAMPLE_TRANSLATIONS: dict[tuple[str, str], dict[str, str]] = {
    ("en", "ur"): {
        "hello": "ہیلو",
        "welcome": "خوش آمدید",
        "how are you": "آپ کیسے ہیں؟",
        "thank you": "شکریہ",
        "goodbye": "الوداع",
    },
    ("ur", "en"): {
        "ہیلو": "hello",
        "خوش آمدید": "welcome",
        "آپ کیسے ہیں": "how are you",
        "شکریہ": "thank you",
        "الوداع": "goodbye",
    },
    ("en", "zh"): {
        "hello": "你好",
        "welcome": "欢迎",
        "how are you": "你好吗",
        "thank you": "谢谢",
    },
    ("en", "es"): {
        "hello": "hola",
        "welcome": "bienvenido",
        "how are you": "¿cómo estás?",
        "thank you": "gracias",
    },
    ("en", "ar"): {
        "hello": "مرحبا",
        "welcome": "أهلا بك",
        "how are you": "كيف حالك",
        "thank you": "شكرا",
    },
}


class OpusMT(BaseMTProvider):
    """OPUS-MT neural machine translation provider."""

    def __init__(self) -> None:
        self._models: dict[str, Any] = {}
        self._tokenizers: dict[str, Any] = {}
        self._http_client: httpx.AsyncClient | None = None
        self._cache: dict[tuple[str, str, str], str] = {}

    def _cache_set(self, key: tuple[str, str, str], value: str) -> None:
        if len(self._cache) >= 512:
            self._cache.clear()
        self._cache[key] = value

    def _get_http_client(self) -> httpx.AsyncClient:
        if self._http_client is None or self._http_client.is_closed:
            self._http_client = httpx.AsyncClient(timeout=4.0)
        return self._http_client

    def _get_model_name(self, source_lang: str, target_lang: str) -> str:
        return f"Helsinki-NLP/opus-mt-{source_lang}-{target_lang}"

    async def translate(self, text: str, source_lang: str, target_lang: str) -> str:
        """Translate text from source to target language."""
        cleaned = text.strip()
        if not cleaned:
            return ""

        if source_lang == target_lang:
            return cleaned

        pair = (source_lang.lower(), target_lang.lower())
        cache_key = (pair[0], pair[1], cleaned)
        if cache_key in self._cache:
            return self._cache[cache_key]

        # Check sample translation dictionary for exact single-phrase match
        if pair in SAMPLE_TRANSLATIONS:
            lowered = cleaned.lower().rstrip(".?! ")
            if lowered in SAMPLE_TRANSLATIONS[pair]:
                return SAMPLE_TRANSLATIONS[pair][lowered]

        # Gemini translation first (key rotation), OPUS-MT fallback below
        if settings.MT_PROVIDER == "gemini" and settings.gemini_api_keys:
            names = {"en": "English", "ur": "Urdu"}
            prompt = (
                f"Translate this {names.get(pair[0], pair[0])} text to "
                f"{names.get(pair[1], pair[1])}. Reply with only the translation, "
                f"natural and correct, no explanation:\n{cleaned}"
            )
            url = (
                "https://generativelanguage.googleapis.com/v1beta/models/"
                f"{settings.GEMINI_MODEL}:generateContent"
            )
            client = self._get_http_client()
            for i, key in enumerate(settings.gemini_api_keys, 1):
                try:
                    resp = await client.post(
                        url,
                        headers={"x-goog-api-key": key},
                        json={"contents": [{"parts": [{"text": prompt}]}]},
                        timeout=10.0,
                    )
                    if resp.status_code == 200:
                        parts = resp.json()["candidates"][0]["content"]["parts"]
                        result = "".join(part.get("text", "") for part in parts).strip()
                        if result:
                            self._cache_set(cache_key, result)
                            return result
                    logger.warning("Gemini MT key %s error %s, trying next key", i, resp.status_code)
                except Exception as exc:
                    logger.warning("Gemini MT key %s failed (%s), trying next key", i, exc)

        # Attempt to run OPUS-MT HuggingFace model if installed
        model_name = self._get_model_name(pair[0], pair[1])
        try:
            from transformers import MarianMTModel, MarianTokenizer

            if model_name not in self._models:
                logger.info("Loading OPUS-MT model: %s...", model_name)
                self._tokenizers[model_name] = MarianTokenizer.from_pretrained(model_name)
                self._models[model_name] = MarianMTModel.from_pretrained(model_name)

            tokenizer = self._tokenizers[model_name]
            model = self._models[model_name]

            inputs = tokenizer([cleaned], return_tensors="pt", padding=True)
            outputs = model.generate(**inputs)
            translated = tokenizer.decode(outputs[0], skip_special_tokens=True)
            self._cache_set(cache_key, translated)
            return translated
        except Exception as exc:
            logger.debug("OPUS-MT local model skipped: %s", exc)

        # High-accuracy online translation fallback via MyMemory API (reusing pooled client)
        try:
            url = "https://api.mymemory.translated.net/get"
            params = {"q": cleaned, "langpair": f"{pair[0]}|{pair[1]}"}
            client = self._get_http_client()
            resp = await client.get(url, params=params)
            if resp.status_code == 200:
                data = resp.json()
                translated_text = data.get("responseData", {}).get("translatedText")
                if translated_text and not translated_text.startswith("MYMEMORY WARNING"):
                    result = html.unescape(translated_text).strip()
                    self._cache_set(cache_key, result)
                    return result
        except Exception as net_exc:
            logger.debug("Online translation fallback failed: %s", net_exc)

        # Clean fallback formatting if offline
        return f"[{target_lang.upper()}] {cleaned}"
