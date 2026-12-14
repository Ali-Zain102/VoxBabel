# VoxBabel Backend — Database Models
"""
SQLAlchemy ORM models: Meeting, Participant, and Transcript.
Follows Architecture.md specifications.
"""

import uuid
from datetime import datetime, timezone

from sqlalchemy import DateTime, ForeignKey, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import JSON

UTC = timezone.utc  # noqa: UP017 - Python 3.10 compat (HF Space runtime)

from app.db.connection import Base


def utc_now() -> datetime:
    """Helper to return current timezone-aware UTC datetime."""
    return datetime.now(UTC)


# JSON column with native PostgreSQL JSONB variant
JsonVariant = JSON().with_variant(JSONB, "postgresql")


class Meeting(Base):
    """Meeting room session."""

    __tablename__ = "meeting"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    room_code: Mapped[str] = mapped_column(
        String(16),
        unique=True,
        index=True,
        nullable=False,
    )
    host_name: Mapped[str] = mapped_column(
        String(100),
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utc_now,
        nullable=False,
    )
    ended_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        default=None,
    )

    # Relationships
    participants: Mapped[list["Participant"]] = relationship(
        "Participant",
        back_populates="meeting",
        cascade="all, delete-orphan",
        lazy="selectin",
    )
    transcripts: Mapped[list["Transcript"]] = relationship(
        "Transcript",
        back_populates="meeting",
        cascade="all, delete-orphan",
        lazy="selectin",
    )


class Participant(Base):
    """Active or past participant in a meeting room."""

    __tablename__ = "participant"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    meeting_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("meeting.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    username: Mapped[str] = mapped_column(
        String(100),
        nullable=False,
    )
    language: Mapped[str] = mapped_column(
        String(10),
        nullable=False,
        default="en",
    )
    joined_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utc_now,
        nullable=False,
    )
    left_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        default=None,
    )

    meeting: Mapped["Meeting"] = relationship(
        "Meeting",
        back_populates="participants",
    )


class Transcript(Base):
    """Speech transcription, translations, and pipeline latency log."""

    __tablename__ = "transcript"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    meeting_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("meeting.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    speaker_name: Mapped[str] = mapped_column(
        String(100),
        nullable=False,
    )
    original_text: Mapped[str] = mapped_column(
        Text,
        nullable=False,
    )
    source_lang: Mapped[str] = mapped_column(
        String(10),
        nullable=False,
    )
    translations: Mapped[dict] = mapped_column(
        JsonVariant,
        nullable=False,
        default=dict,
    )
    timings: Mapped[dict] = mapped_column(
        JsonVariant,
        nullable=False,
        default=dict,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utc_now,
        nullable=False,
    )

    meeting: Mapped["Meeting"] = relationship(
        "Meeting",
        back_populates="transcripts",
    )
