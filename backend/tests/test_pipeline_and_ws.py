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
