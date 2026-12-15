# VoxBabel Backend — Pipeline and WebSocket Integration Tests
"""
Tests for AI pipeline execution, VAD, audio chunking, and WebSocket signaling.
"""

import pytest

from app.core.chunker import AudioChunker
from app.core.pipeline import run_pipeline
from app.core.vad import SimpleVAD, calculate_rms


@pytest.mark.asyncio
async def test_pipeline_execution():
    """Verify that the AI pipeline converts audio bytes to transcripts and translations."""
    # 1 second of sample audio bytes (16kHz 16-bit mono = 32000 bytes)
    sample_audio = b"\x00\x05" * 16000
    target_languages = ["ur", "zh", "es"]

    result = await run_pipeline(
        audio_chunk=sample_audio,
        target_languages=target_languages,
        speaker_name="Farhan Ahmad",
    )

    assert result["speaker_name"] == "Farhan Ahmad"
    assert "transcript" in result
    assert isinstance(result["transcript"], str)
    assert "source_lang" in result
    assert "translations" in result
    assert "timings" in result

    # Check that timings are recorded
    timings = result["timings"]
    assert "stt_ms" in timings
    assert "lid_ms" in timings
    assert "mt_ms" in timings
    assert "total_ms" in timings


def test_vad_silence_vs_speech():
    """Test Voice Activity Detection with silence and active signal."""
    vad = SimpleVAD(energy_threshold=200.0)

    # Pure silence (all zeros)
    silence = b"\x00\x00" * 1000
    assert not vad.is_speech(silence)
    assert calculate_rms(silence) == 0.0

    # High amplitude signal
    active_audio = b"\x00\x20" * 1000
    assert vad.is_speech(active_audio)


def test_audio_chunker_segmentation():
    """Test chunker produces chunks when target byte threshold is reached."""
    # 16000 samples/sec * 2 bytes = 32000 bytes/sec
    # 1.5s chunk = 48000 bytes
    chunker = AudioChunker(sample_rate=16000, bytes_per_sample=2, target_duration_sec=1.0)
    assert chunker.target_bytes == 32000

    # Feeding 20000 bytes -> no chunk yet
    ready1 = chunker.add_bytes(b"\x00" * 20000)
    assert len(ready1) == 0

    # Feeding another 20000 bytes (total 40000) -> 1 ready chunk of 32000 bytes
    ready2 = chunker.add_bytes(b"\x00" * 20000)
    assert len(ready2) == 1
    assert len(ready2[0]) == 32000

    # Flushing leaves the remaining 8000 bytes
    flushed = chunker.flush()
    assert flushed is not None
    assert len(flushed) == 8000


@pytest.mark.asyncio
async def test_tts_synthesis_and_fallbacks(monkeypatch):
    """Verify PiperTTS returns edge-tts audio, fails silent, pipeline returns tts_audio."""
    from app.providers import get_mt_provider, get_stt_provider, get_tts_provider
    from app.providers.tts.piper import PiperTTS

    async def fake_edge_tts(self, text, lang, gender="female"):
        return b"fake-mp3-audio-bytes"

    # No network in tests: stub the edge-tts call.
    monkeypatch.setattr(PiperTTS, "_synthesize_edge_tts", fake_edge_tts)
    tts = PiperTTS()
    audio_bytes = await tts.synthesize("Hello world, this is a test.", "en")
    assert audio_bytes == b"fake-mp3-audio-bytes"

    async def failing_edge_tts(self, text, lang, gender="female"):
        raise RuntimeError("network down")

    # Failure returns no audio (captions only), never a placeholder beep.
    monkeypatch.setattr(PiperTTS, "_synthesize_edge_tts", failing_edge_tts)
    assert await tts.synthesize("Hello world, this is a test.", "en") == b""

    # Factory methods return valid instances
    assert get_tts_provider() is not None
    assert get_stt_provider() is not None
    assert get_mt_provider() is not None

    # Pipeline with speech synthesis
    sample_audio = b"\x00\x05" * 16000
    res = await run_pipeline(
        audio_chunk=sample_audio,
        target_languages=["ur", "es"],
        speaker_name="Tester",
        synthesize_speech=True,
    )

    assert "tts_audio" in res
    assert isinstance(res["tts_audio"], dict)
    assert "tts_ms" in res["timings"]


@pytest.mark.asyncio
async def test_groq_stt_silence_skip_and_rate_limit_cooldown(monkeypatch):
    """Verify GroqSTT skips raw PCM silence, filters junk, and cools down on 429."""
    from app.providers.stt.groq import GroqSTT

    stt = GroqSTT()
    stt.api_keys = ["test-groq-key"]

    calls: list[dict] = []

    class FakeResp:
        def __init__(self, status_code: int, body: dict, headers: dict | None = None):
            self.status_code = status_code
            self._body = body
            self.headers = headers or {}
            self.text = ""

        def json(self):
            return self._body

    class FakeClient:
        is_closed = False

        async def post(self, url, headers=None, files=None, data=None):
            calls.append(data or {})
            if len(calls) == 1:
                return FakeResp(200, {"text": "Thank you."})  # junk hallucination
            if len(calls) == 2:
                return FakeResp(200, {"text": "Hello team"})
            return FakeResp(429, {}, {"retry-after": "30"})

    fallback_calls: list[tuple[str | None, str | None]] = []

    class FakeFallback:
        async def transcribe(self, audio, language=None, initial_prompt=None):
            fallback_calls.append((language, initial_prompt))
            return "fallback transcript"

    monkeypatch.setattr(stt, "_get_client", lambda: FakeClient())
    monkeypatch.setattr(stt, "_get_fallback", lambda: FakeFallback())

    # 1) Raw PCM silence never hits Groq
    silence = b"\x00\x00" * 1000
    assert await stt.transcribe(silence, language="en") == ""
    assert len(calls) == 0

    # 2) Junk hallucination is filtered out
    speech = b"\x00\x20" * 1000
    assert await stt.transcribe(speech, language="auto", initial_prompt="VoxBabel") == ""
    assert len(calls) == 1
    assert "language" not in calls[0]
    assert calls[0]["prompt"] == "VoxBabel"

    # 3) Valid transcript passes through
    assert await stt.transcribe(speech, language="en") == "Hello team"
    assert len(calls) == 2

    # 4) 429 triggers cooldown and falls back; next chunk skips Groq HTTP call
    assert await stt.transcribe(speech, language="en") == "fallback transcript"
    assert await stt.transcribe(speech, language="auto", initial_prompt="VoxBabel") == (
        "fallback transcript"
    )
    assert len(calls) == 3
    assert fallback_calls == [("en", None), (None, "VoxBabel")]
