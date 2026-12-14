# VoxBabel Backend — AI Pipeline Orchestrator
"""
Orchestrates the full speech-to-speech / live captioning pipeline:
  Audio Chunk → STT (Whisper/Google) → LID (fastText) → Parallel MT (OPUS-MT/Google) → TTS (Piper/Google)

Records component latency metrics at every stage via PipelineTimings (supporting RQ1).
"""

import asyncio
import base64
import logging
from typing import Any

from app.core.timing import PipelineTimings
from app.providers import get_lid_provider, get_mt_provider, get_stt_provider, get_tts_provider

logger = logging.getLogger(__name__)


async def run_pipeline(
    audio_chunk: bytes,
    target_languages: list[str] | set[str],
    speaker_name: str = "Speaker",
    source_lang: str | None = None,
    synthesize_speech: bool = True,
    glossary: list[str] | None = None,
) -> dict[str, Any]:
    """Process a single speech audio chunk through the complete translation pipeline.

    Args:
        audio_chunk: Raw audio bytes from speaker microphone.
        target_languages: Unique language codes requested by listeners in the room.
        speaker_name: Display name of the speaking participant.
        source_lang: Optional manual source language override.
        synthesize_speech: Whether to generate TTS audio bytes for translated text.

    Returns:
        Dictionary containing transcript, detected language, translations, tts_audio, and timing breakdown.
    """
    stt_provider = get_stt_provider()
    lid_provider = get_lid_provider()
    mt_provider = get_mt_provider()
    tts_provider = get_tts_provider()

    timings = PipelineTimings()
    timings.mark_start()

    # Stage 1: Speech-to-Text (STT)
    prompt = ", ".join(glossary[:30]) if glossary else None
    whisper_lang: str | None = None
    if hasattr(stt_provider, "transcribe_with_lang"):
        transcript, whisper_lang = await stt_provider.transcribe_with_lang(
            audio_chunk, language=source_lang, initial_prompt=prompt
        )
    elif prompt and hasattr(stt_provider, "transcribe") and "initial_prompt" in stt_provider.transcribe.__code__.co_varnames:
        transcript = await stt_provider.transcribe(audio_chunk, language=source_lang, initial_prompt=prompt)
    else:
        transcript = await stt_provider.transcribe(audio_chunk, language=source_lang)
    timings.mark_stt()

    if not transcript.strip():
        timings.mark_lid()
        timings.mark_mt()
        timings.mark_tts()
        timings.mark_delivered()
        return {
            "speaker_name": speaker_name,
            "transcript": "",
            "source_lang": source_lang or "en",
            "translations": {},
            "tts_audio": {},
            "timings": timings.breakdown(),
        }

    # Stage 2: Language Identification (LID)
    detected_lang = source_lang if (source_lang and source_lang != "auto") else None
    if not detected_lang:
        if hasattr(lid_provider, "detect") and "whisper_lang" in lid_provider.detect.__code__.co_varnames:
            detected_lang = await lid_provider.detect(transcript, whisper_lang=whisper_lang)
        else:
            detected_lang = await lid_provider.detect(transcript)
    timings.mark_lid()

    # Stage 3: Machine Translation (MT) in Parallel
    unique_targets = {lang for lang in target_languages if lang and lang != detected_lang}
    translations: dict[str, str] = {}

    if unique_targets:

        async def translate_one(lang: str) -> tuple[str, str]:
            res = await mt_provider.translate(transcript, detected_lang, lang)
            return lang, res

        results = await asyncio.gather(*(translate_one(lang) for lang in unique_targets))
        translations = dict(results)

    timings.mark_mt()

    # Stage 4: Text-to-Speech (TTS) Synthesis
    tts_audio: dict[str, str] = {}
    if synthesize_speech and translations:

        async def synthesize_one(lang: str, translated_text: str) -> tuple[str, str]:
            try:
                audio_bytes = await tts_provider.synthesize(translated_text, lang)
                return lang, base64.b64encode(audio_bytes).decode("ascii")
            except Exception as tts_err:
                logger.debug("TTS synthesis failed for %s: %s", lang, tts_err)
                return lang, ""

        tts_results = await asyncio.gather(
            *(synthesize_one(lang, text) for lang, text in translations.items())
        )
        tts_audio = {lang: b64 for lang, b64 in tts_results if b64}

    timings.mark_tts()
    timings.mark_delivered()

    return {
        "speaker_name": speaker_name,
        "transcript": transcript,
        "source_lang": detected_lang,
        "translations": translations,
        "tts_audio": tts_audio,
        "timings": timings.breakdown(),
    }
