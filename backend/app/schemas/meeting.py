# VoxBabel Backend — Meeting Pydantic Schemas
"""
Request and response validation models for meetings, participants, and transcripts.
"""

import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator

# Supported languages in VoxBabel.
# Testing lock: English + Urdu only, so speech recognition never guesses
# another language. Other languages stay in the code for later.
ALLOWED_LANGUAGES = {"en", "ur"}


class ParticipantJoin(BaseModel):
    """Schema for joining a meeting room."""

    username: str = Field(..., min_length=1, max_length=100, description="Display name")
    language: str = Field(..., description="Target translation language code (e.g. 'en', 'ur')")
    passcode: str | None = Field(default=None, description="Optional room passcode if required")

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
    role: str = "member"
    status: str = "joined"

    model_config = ConfigDict(from_attributes=True)


class MeetingCreate(BaseModel):
    """Schema for creating a new meeting room."""

    host_name: str = Field(..., min_length=1, max_length=100, description="Host display name")
    title: str | None = Field(default=None, max_length=120)
    agenda: str | None = Field(default=None, max_length=1000)
    scheduled_time: str | None = Field(default=None, max_length=80)
    language: str = Field(default="en")
    room_code: str | None = Field(default=None, max_length=16)

    @field_validator("host_name")
    @classmethod
    def sanitize_host_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Host name cannot be blank")
        return cleaned

    @field_validator("language")
    @classmethod
    def validate_language(cls, v: str) -> str:
        normalized = v.strip().lower()
        if normalized not in ALLOWED_LANGUAGES:
            return "en"
        return normalized


class MeetingResponse(BaseModel):
    """Meeting details response."""

    id: uuid.UUID
    room_code: str
    host_name: str
    created_at: datetime
    ended_at: datetime | None = None
    participants: list[ParticipantResponse] = []
    host_token: str | None = None
    settings: dict[str, Any] | None = None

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
