# VoxBabel — Whisper STT Provider
"""
Speech-to-Text implementation using faster-whisper.
Transcribes audio byte chunks into text.
"""

import asyncio
import io
import logging
import wave
from typing import Any

from app.providers.base import BaseSTTProvider

logger = logging.getLogger(__name__)

# Compatibility patch for PyAV 14+ where metadata_errors was removed
try:
    import av

    if hasattr(av, "open"):
        _orig_av_open = av.open

        def _patched_av_open(*args: Any, **kwargs: Any) -> Any:
            kwargs.pop("metadata_errors", None)
            return _orig_av_open(*args, **kwargs)

        av.open = _patched_av_open
except Exception as patch_exc:
    logger.debug("PyAV patch skipped: %s", patch_exc)


def _wrap_container(audio: bytes) -> io.BytesIO:
    """Ensure audio bytes have a valid container (WAV or WebM) for PyAV decoding."""
    # Already a recognized container
    if audio.startswith((b"RIFF", b"\x1a\x45\xdf\xa3", b"OggS")):
        return io.BytesIO(audio)

    # Wrap raw 16-bit 16kHz PCM in a standard WAV header
    wav_io = io.BytesIO()
    with wave.open(wav_io, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(16000)
        wf.writeframes(audio)
    wav_io.seek(0)
    return wav_io


class WhisperSTT(BaseSTTProvider):
    """Local Speech-to-Text provider powered by faster-whisper."""

    def __init__(self, model_size: str = "base", device: str = "auto") -> None:
        self.model_size = model_size
        self.device = device
        self._model: Any = None
        self._is_loaded = False
        self._lock = asyncio.Lock()

    def _load_model(self) -> None:
        if self._is_loaded:
            return
        try:
            from faster_whisper import WhisperModel

            logger.info("Loading faster-whisper model '%s' on %s...", self.model_size, self.device)
            compute_type = "int8" if self.device in ("cpu", "auto") else "default"
            self._model = WhisperModel(
                self.model_size,
                device=self.device,
                compute_type=compute_type,
                cpu_threads=4,
            )
            self._is_loaded = True
            logger.info("faster-whisper model loaded successfully.")
        except Exception as exc:
            logger.warning(
                "Could not load faster-whisper model: %s. Using lightweight fallback.", exc
            )
            self._model = None
            self._is_loaded = True

    async def preload(self) -> None:
        """Preload model weights in a worker thread to avoid first-utterance cold start."""
        if not self._is_loaded:
            async with self._lock:
                if not self._is_loaded:
                    await asyncio.to_thread(self._load_model)

    async def transcribe(self, audio: bytes, language: str | None = None) -> str:
        """Convert audio bytes to text transcript.

        Args:
            audio: Raw PCM, WAV or WebM bytes.
            language: Optional ISO 639-1 language hint (skips per-chunk detection).

        Returns:
            Extracted text transcript.
        """
        if not audio or len(audio) < 100:
            return ""

        await self.preload()

        if self._model is not None:
            try:
                def _do_transcribe() -> str:
                    audio_stream = _wrap_container(audio)
                    kwargs: dict[str, Any] = {
                        "beam_size": 1,
                        "best_of": 1,
                        "without_timestamps": True,
                        "vad_filter": True,
                        "vad_parameters": {"min_silence_duration_ms": 500, "speech_pad_ms": 400},
                        "no_speech_threshold": 0.6,
                        "compression_ratio_threshold": 2.4,
                        "condition_on_previous_text": False,
                        "temperature": 0.0,
                    }
                    if language:
                        kwargs["language"] = language
                    segments, _ = self._model.transcribe(audio_stream, **kwargs)
                    return " ".join([seg.text.strip() for seg in segments if seg.text]).strip()

                text = await asyncio.to_thread(_do_transcribe)
                return text
            except Exception as exc:
                logger.debug("Whisper transcription error: %s", exc)
                return ""

        return ""
