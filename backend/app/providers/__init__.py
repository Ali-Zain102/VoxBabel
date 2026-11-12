# VoxBabel — Provider Factory
"""
Central factory module for instantiating AI providers (STT, LID, MT, TTS)
based on configuration settings (local vs cloud).
Caches singletons so models are retained in memory.
"""

from app.config import settings
from app.providers.base import BaseLIDProvider, BaseMTProvider, BaseSTTProvider, BaseTTSProvider
from app.providers.lid.fasttext import FastTextLID
from app.providers.mt.google import GoogleMT
from app.providers.mt.opus import OpusMT
from app.providers.stt.google import GoogleSTT
from app.providers.stt.groq import GroqSTT
from app.providers.stt.whisper import WhisperSTT
from app.providers.tts.google import GoogleTTS
from app.providers.tts.piper import PiperTTS

_stt_provider: BaseSTTProvider | None = None
_lid_provider: BaseLIDProvider | None = None
_mt_provider: BaseMTProvider | None = None
_tts_provider: BaseTTSProvider | None = None


def get_stt_provider() -> BaseSTTProvider:
    """Return active Speech-to-Text provider singleton."""
    global _stt_provider
    if _stt_provider is None:
        provider = settings.STT_PROVIDER.lower()
        if provider == "google":
            _stt_provider = GoogleSTT()
        elif provider == "groq" or (provider == "whisper" and settings.GROQ_API_KEY):
            _stt_provider = GroqSTT()
        else:
            _stt_provider = WhisperSTT(model_size=settings.WHISPER_MODEL_SIZE)
    return _stt_provider


def get_lid_provider() -> BaseLIDProvider:
    """Return active Language Identification provider singleton."""
    global _lid_provider
    if _lid_provider is None:
        _lid_provider = FastTextLID()
    return _lid_provider


def get_mt_provider() -> BaseMTProvider:
    """Return active Machine Translation provider singleton."""
    global _mt_provider
    if _mt_provider is None:
        if settings.MT_PROVIDER.lower() == "google":
            _mt_provider = GoogleMT()
        else:
            _mt_provider = OpusMT()
    return _mt_provider


def get_tts_provider() -> BaseTTSProvider:
    """Return active Text-to-Speech provider singleton."""
    global _tts_provider
    if _tts_provider is None:
        if settings.TTS_PROVIDER.lower() == "google":
            _tts_provider = GoogleTTS()
        else:
            _tts_provider = PiperTTS()
    return _tts_provider
