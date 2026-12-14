# VoxBabel Backend — WebSocket Message Schemas
"""
Pydantic schemas for WebRTC signaling, audio ingestion, live sync, and caption broadcast.
"""

import uuid
from datetime import datetime, timezone

from enum import Enum
from typing import Any

from pydantic import BaseModel, Field

UTC = timezone.utc  # noqa: UP017 - Python 3.10 compat (HF Space)


class WSMessageType(str, Enum):
    # Signaling
    JOIN = "join"
    PEER_JOINED = "peer_joined"
    PEER_LEFT = "peer_left"
    ROOM_PEERS = "room_peers"
    ROOM_STATE = "room_state"
    OFFER = "offer"
    ANSWER = "answer"
    ICE_CANDIDATE = "ice_candidate"

    # Live Sync & Collaboration
    STATE_UPDATE = "state_update"
    PEER_UPDATED = "peer_updated"
    CHAT_SEND = "chat_send"
    CHAT_MESSAGE = "chat_message"
    CHAT_DELETE = "chat_delete"
    CHAT_DELETED = "chat_deleted"
    REACTION = "reaction"
    POLL_VOTE = "poll_vote"
    POLL_UPDATE = "poll_update"
    REQUEST_UNMUTE = "request_unmute"
    WAITING_STATUS = "waiting_status"

    # Host Actions (Server-verified)
    HOST_ACTION = "host_action"
    SETTINGS_UPDATED = "settings_updated"
    RECORDING_UPDATED = "recording_updated"
    BREAKOUT_UPDATED = "breakout_updated"
    BREAKOUT_BROADCAST = "breakout_broadcast"
    HOST_REQUEST = "host_request"
    REMOVED = "removed"
    MEETING_ENDED = "meeting_ended"
    HOST_TRANSFERRED = "host_transferred"
    SOLO_TIMER = "solo_timer"
    EXTEND_SOLO_TIMER = "extend_solo_timer"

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
