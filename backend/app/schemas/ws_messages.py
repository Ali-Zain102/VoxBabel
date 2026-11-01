# VoxBabel Backend — WebSocket Message Schemas
"""
Pydantic schemas for WebRTC signaling, audio ingestion, and caption broadcast.
"""

import uuid
from datetime import UTC, datetime
from enum import Enum
from typing import Any

from pydantic import BaseModel, Field


class WSMessageType(str, Enum):
    # Signaling
    JOIN = "join"
    PEER_JOINED = "peer_joined"
    PEER_LEFT = "peer_left"
    ROOM_PEERS = "room_peers"
    OFFER = "offer"
    ANSWER = "answer"
    ICE_CANDIDATE = "ice_candidate"

    # Audio & Captions
    AUDIO_CHUNK = "audio_chunk"
    CAPTION = "caption"
    LANGUAGE_UPDATE = "language_update"

    # System
    ERROR = "error"
    PING = "ping"
    PONG = "pong"


class SignalingMessage(BaseModel):
    """Schema for WebRTC signaling frames between peers."""

    type: WSMessageType
    room_code: str
    from_peer_id: str | None = None
    to_peer_id: str | None = None
    payload: dict[str, Any] = Field(default_factory=dict)
    timestamp: datetime = Field(default_factory=lambda: datetime.now(UTC))


class CaptionMessage(BaseModel):
    """Schema for live translated caption frames pushed to listeners."""

    type: WSMessageType = WSMessageType.CAPTION
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    speaker_name: str
    original_text: str
    source_lang: str
    translated_text: str
    target_lang: str
    is_final: bool = True
    timings: dict[str, float] = Field(default_factory=dict)
    timestamp: datetime = Field(default_factory=lambda: datetime.now(UTC))


class LanguageUpdateMessage(BaseModel):
    """Schema for updating a participant's preferred target language."""

    type: WSMessageType = WSMessageType.LANGUAGE_UPDATE
    peer_id: str
    target_lang: str
