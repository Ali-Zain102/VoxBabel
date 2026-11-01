# VoxBabel Backend — Meeting Pydantic Schemas
"""
Request and response validation models for meetings, participants, and transcripts.
"""

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

# Supported languages in VoxBabel
ALLOWED_LANGUAGES = {"en", "ur", "zh", "ar", "es"}


class ParticipantJoin(BaseModel):
    """Schema for joining a meeting room."""

    username: str = Field(..., min_length=1, max_length=100, description="Display name")
    language: str = Field(..., description="Target translation language code (e.g. 'en', 'ur')")

    @field_validator("username")
    @classmethod
    def sanitize_username(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Username cannot be blank")
        return cleaned

    @field_validator("language")
    @classmethod
    def validate_language(cls, v: str) -> str:
        normalized = v.strip().lower()
        if normalized not in ALLOWED_LANGUAGES:
            raise ValueError(
                f"Unsupported language '{v}'. Allowed languages: {sorted(ALLOWED_LANGUAGES)}"
            )
        return normalized


class ParticipantLeave(BaseModel):
    """Schema for leaving a meeting room."""

    participant_id: uuid.UUID | None = None
    username: str | None = None


class ParticipantResponse(BaseModel):
    """Participant details response."""

    id: uuid.UUID
    meeting_id: uuid.UUID
    username: str
    language: str
    joined_at: datetime
    left_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)


class MeetingCreate(BaseModel):
    """Schema for creating a new meeting room."""

    host_name: str = Field(..., min_length=1, max_length=100, description="Host display name")

    @field_validator("host_name")
    @classmethod
    def sanitize_host_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Host name cannot be blank")
        return cleaned


class MeetingResponse(BaseModel):
    """Meeting details response."""

    id: uuid.UUID
    room_code: str
    host_name: str
    created_at: datetime
    ended_at: datetime | None = None
    participants: list[ParticipantResponse] = []

    model_config = ConfigDict(from_attributes=True)


class TranscriptResponse(BaseModel):
    """Meeting transcript response."""

    id: uuid.UUID
    meeting_id: uuid.UUID
    speaker_name: str
    original_text: str
    source_lang: str
    translations: dict[str, str] = Field(default_factory=dict)
    timings: dict[str, float] = Field(default_factory=dict)
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)
