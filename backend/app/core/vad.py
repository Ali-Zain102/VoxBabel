# VoxBabel Backend — Voice Activity Detection (VAD)
"""
Detects active speech vs silence in audio streams to avoid
unnecessary transcription overhead during silent pauses.
"""

import math
import struct


def calculate_rms(audio_data: bytes) -> float:
    """Calculate the Root Mean Square (RMS) energy level of 16-bit PCM audio."""
    if not audio_data or len(audio_data) < 2:
        return 0.0

    count = len(audio_data) // 2
    format_str = f"<{count}h"
    try:
        shorts = struct.unpack(format_str, audio_data[: count * 2])
    except struct.error:
        return 0.0

    sum_squares = sum(s * s for s in shorts)
    return math.sqrt(sum_squares / count)


class SimpleVAD:
    """Energy-based voice activity detector."""

    def __init__(self, energy_threshold: float = 300.0) -> None:
        self.energy_threshold = energy_threshold

    def is_speech(self, audio_data: bytes) -> bool:
        """Return True if the audio energy exceeds the speech threshold."""
        rms = calculate_rms(audio_data)
        return rms >= self.energy_threshold
