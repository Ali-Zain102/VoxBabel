# VoxBabel — Text-to-Speech Provider
"""
Neural Text-to-Speech via edge-tts with male/female voices per language.

The local Piper voice was never wired to a voice model file, so synthesis
silently fell through to a 440 Hz test tone. Until real Piper voices are
configured, edge-tts is the voice path; on failure we return no audio
(captions still show) instead of playing a beep.
Supports language codes: en, ur, zh, ar, es, ko, ja.
"""

import asyncio
import logging

from app.providers.base import BaseTTSProvider

logger = logging.getLogger(__name__)

EDGE_VOICE_MAP_FEMALE: dict[str, str] = {
    "en": "en-US-AriaNeural",
    "ur": "ur-PK-UzmaNeural",
    "zh": "zh-CN-XiaoxiaoNeural",
    "ar": "ar-SA-ZariyahNeural",
    "es": "es-ES-ElviraNeural",
    "ko": "ko-KR-SunHiNeural",
    "ja": "ja-JP-NanamiNeural",
}

EDGE_VOICE_MAP_MALE: dict[str, str] = {
    "en": "en-US-GuyNeural",
    "ur": "ur-PK-AsadNeural",
    "zh": "zh-CN-YunxiNeural",
    "ar": "ar-SA-HamedNeural",
    "es": "es-ES-AlvaroNeural",
    "ko": "ko-KR-InJoonNeural",
    "ja": "ja-JP-KeitaNeural",
}

EDGE_VOICE_MAP = EDGE_VOICE_MAP_FEMALE


class PiperTTS(BaseTTSProvider):
    """Text-to-Speech provider using edge-tts neural voices (male/female)."""

    async def _synthesize_edge_tts(self, text: str, lang: str, gender: str = "female") -> bytes:
        """Synthesize natural spoken MP3 audio via edge-tts."""
        import edge_tts

        voice_map = EDGE_VOICE_MAP_MALE if gender == "male" else EDGE_VOICE_MAP_FEMALE
        voice = voice_map.get(
            lang.lower(), "en-US-GuyNeural" if gender == "male" else "en-US-AriaNeural"
        )
        comm = edge_tts.Communicate(text, voice)
        chunks: list[bytes] = []
        async for msg in comm.stream():
            if msg["type"] == "audio":
                chunks.append(msg["data"])
        return b"".join(chunks)

    async def synthesize(self, text: str, lang: str = "en", gender: str = "female") -> bytes:
        """Convert text into synthesized audio bytes (MP3), or b"" on failure."""
        if not text.strip():
            return b""

        try:
            audio = await asyncio.wait_for(
                self._synthesize_edge_tts(text, lang, gender=gender), timeout=8.0
            )
            if audio:
                return audio
            logger.warning("edge-tts returned no audio for lang=%s gender=%s", lang, gender)
        except Exception as exc:
            logger.warning("edge-tts synthesis failed (%s); captions only.", exc)

        return b""
