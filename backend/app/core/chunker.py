# VoxBabel Backend — Audio Chunker
"""
Buffers incoming audio stream into overlapping or windowed chunks
(1-2 seconds) optimized for real-time STT ingestion.
"""

from collections import deque


class AudioChunker:
    """Buffers stream of audio bytes until a target chunk duration is reached."""

    def __init__(
        self, sample_rate: int = 16000, bytes_per_sample: int = 2, target_duration_sec: float = 1.5
    ) -> None:
        self.sample_rate = sample_rate
        self.bytes_per_sample = bytes_per_sample
        self.target_bytes = int(sample_rate * bytes_per_sample * target_duration_sec)
        self._buffer: bytearray = bytearray()
        self._chunks: deque[bytes] = deque()

    def add_bytes(self, data: bytes) -> list[bytes]:
        """Add incoming audio bytes to the buffer and return any ready chunks."""
        self._buffer.extend(data)
        ready: list[bytes] = []

        while len(self._buffer) >= self.target_bytes:
            chunk = bytes(self._buffer[: self.target_bytes])
            ready.append(chunk)
            # Advance buffer
            del self._buffer[: self.target_bytes]

        return ready

    def flush(self) -> bytes | None:
        """Flush any remaining buffered audio bytes."""
        if self._buffer:
            chunk = bytes(self._buffer)
            self._buffer.clear()
            return chunk
        return None
