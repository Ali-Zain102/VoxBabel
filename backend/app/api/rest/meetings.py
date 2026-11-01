# VoxBabel Backend — Meeting REST Endpoints
"""
REST API routes for creating, joining, leaving, and querying meeting rooms.
"""

import logging
import secrets
import string

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.connection import get_db
from app.db.models import Meeting, Participant, Transcript, utc_now
from app.schemas.meeting import (
    MeetingCreate,
    MeetingResponse,
    ParticipantJoin,
    ParticipantLeave,
    ParticipantResponse,
    TranscriptResponse,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/meetings", tags=["meetings"])

MAX_PARTICIPANTS_PER_ROOM = 6


def generate_room_code(length: int = 6) -> str:
    """Generate a clean, readable uppercase alphanumeric room code."""
    alphabet = string.ascii_uppercase + string.digits
    # Exclude ambiguous characters (0, O, 1, I)
    unambiguous = "".join(c for c in alphabet if c not in "0O1I")
    return "".join(secrets.choice(unambiguous) for _ in range(length))


@router.post("", response_model=MeetingResponse, status_code=status.HTTP_201_CREATED)
async def create_meeting(
    payload: MeetingCreate,
    db: AsyncSession = Depends(get_db),
) -> Meeting:
    """Create a new meeting room and register the host."""
    # Ensure generated code is unique
    for _ in range(5):
        code = generate_room_code()
        existing = await db.scalar(select(Meeting).where(Meeting.room_code == code))
        if not existing:
            break
    else:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to generate a unique room code. Please try again.",
        )

    meeting = Meeting(
        room_code=code,
        host_name=payload.host_name,
    )
    db.add(meeting)
    await db.flush()

    # Automatically add the host as the initial participant
    host_participant = Participant(
        meeting_id=meeting.id,
        username=payload.host_name,
        language="en",
    )
    db.add(host_participant)
    await db.commit()
    await db.refresh(meeting)
    return meeting


@router.get("/{room_code}", response_model=MeetingResponse)
async def get_meeting(
    room_code: str,
    db: AsyncSession = Depends(get_db),
) -> Meeting:
    """Get active meeting details, including participant list."""
    clean_code = room_code.strip().upper()
    query = select(Meeting).where(Meeting.room_code == clean_code)
    meeting = await db.scalar(query)

    if not meeting:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Meeting room '{clean_code}' not found.",
        )

    if meeting.ended_at is not None:
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail=f"Meeting room '{clean_code}' has already ended.",
        )

    return meeting


@router.post("/{room_code}/join", response_model=ParticipantResponse)
async def join_meeting(
    room_code: str,
    payload: ParticipantJoin,
    db: AsyncSession = Depends(get_db),
) -> Participant:
    """Join an active meeting room with chosen target language."""
    clean_code = room_code.strip().upper()
    meeting = await db.scalar(select(Meeting).where(Meeting.room_code == clean_code))

    if not meeting or meeting.ended_at is not None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Meeting room '{clean_code}' is not active.",
        )

    # Check capacity limit
    active_participants = [p for p in meeting.participants if p.left_at is None]
    if len(active_participants) >= MAX_PARTICIPANTS_PER_ROOM:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Meeting room is full (maximum {MAX_PARTICIPANTS_PER_ROOM} participants).",
        )

    participant = Participant(
        meeting_id=meeting.id,
        username=payload.username,
        language=payload.language,
    )
    db.add(participant)
    await db.commit()
    await db.refresh(participant)
    return participant


@router.post("/{room_code}/leave")
async def leave_meeting(
    room_code: str,
    payload: ParticipantLeave,
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Mark a participant as left from the meeting room."""
    clean_code = room_code.strip().upper()
    meeting = await db.scalar(select(Meeting).where(Meeting.room_code == clean_code))

    if not meeting:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Meeting room '{clean_code}' not found.",
        )

    updated = False
    for p in meeting.participants:
        matches_id = payload.participant_id and p.id == payload.participant_id
        matches_user = payload.username and p.username == payload.username
        if (matches_id or matches_user) and p.left_at is None:
            p.left_at = utc_now()
            updated = True
            break

    if updated:
        await db.commit()

    return {"status": "ok", "room_code": clean_code}


@router.get("/{room_code}/transcripts", response_model=list[TranscriptResponse])
async def get_meeting_transcripts(
    room_code: str,
    db: AsyncSession = Depends(get_db),
) -> list[Transcript]:
    """Retrieve full transcript logs and translation timings for a meeting."""
    clean_code = room_code.strip().upper()
    meeting = await db.scalar(select(Meeting).where(Meeting.room_code == clean_code))

    if not meeting:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Meeting room '{clean_code}' not found.",
        )

    query = (
        select(Transcript)
        .where(Transcript.meeting_id == meeting.id)
        .order_by(Transcript.created_at.asc())
    )
    result = await db.scalars(query)
    return list(result.all())


@router.get("/{room_code}/stats")
async def get_meeting_stats(
    room_code: str,
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Retrieve statistical performance analytics and latency averages for a meeting session."""
    clean_code = room_code.strip().upper()
    meeting = await db.scalar(select(Meeting).where(Meeting.room_code == clean_code))
    if not meeting:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Meeting room '{clean_code}' not found.",
        )

    query = select(Transcript).where(Transcript.meeting_id == meeting.id)
    transcripts = list((await db.scalars(query)).all())

    total_utterances = len(transcripts)
    if total_utterances == 0:
        return {
            "room_code": clean_code,
            "total_utterances": 0,
            "participants_count": len(meeting.participants),
            "average_timings_ms": {},
        }

    stt_sum = sum(t.timings.get("stt_ms", 0.0) for t in transcripts if t.timings)
    lid_sum = sum(t.timings.get("lid_ms", 0.0) for t in transcripts if t.timings)
    mt_sum = sum(t.timings.get("mt_ms", 0.0) for t in transcripts if t.timings)
    tts_sum = sum(t.timings.get("tts_ms", 0.0) for t in transcripts if t.timings)
    total_sum = sum(t.timings.get("total_ms", 0.0) for t in transcripts if t.timings)

    return {
        "room_code": clean_code,
        "total_utterances": total_utterances,
        "participants_count": len(meeting.participants),
        "average_timings_ms": {
            "stt_ms": round(stt_sum / total_utterances, 2),
            "lid_ms": round(lid_sum / total_utterances, 2),
            "mt_ms": round(mt_sum / total_utterances, 2),
            "tts_ms": round(tts_sum / total_utterances, 2),
            "total_ms": round(total_sum / total_utterances, 2),
        },
    }


@router.get("/{room_code}/export/txt")
async def export_transcript_txt(
    room_code: str,
    db: AsyncSession = Depends(get_db),
) -> str:
    """Export formatted plain-text conversation script of the meeting."""
    clean_code = room_code.strip().upper()
    meeting = await db.scalar(select(Meeting).where(Meeting.room_code == clean_code))
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")

    query = select(Transcript).where(Transcript.meeting_id == meeting.id).order_by(Transcript.created_at.asc())
    transcripts = list((await db.scalars(query)).all())

    lines = [f"=== VoxBabel Meeting Transcript: {clean_code} ===", ""]
    for t in transcripts:
        ts = t.created_at.strftime("%H:%M:%S")
        lines.append(f"[{ts}] {t.speaker_name} ({t.source_lang}): {t.original_text}")
        if t.translations:
            for lang, trans_text in t.translations.items():
                lines.append(f"   -> [{lang.upper()}]: {trans_text}")
        lines.append("")

    return "\n".join(lines)
