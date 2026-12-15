# VoxBabel Backend — Meeting REST Endpoints
"""
REST API routes for creating, joining, leaving, querying, and managing meeting rooms.
"""

import csv
import io
import logging
import secrets
import string

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from fastapi.responses import PlainTextResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.session import session_manager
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
    unambiguous = "".join(c for c in alphabet if c not in "0O1I")
    return "".join(secrets.choice(unambiguous) for _ in range(length))


def _normalize_code(raw: str) -> str:
    return raw.strip().upper()


@router.get("/ice-servers")
async def get_ice_servers(
    room_code: str = Query(...),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Return WebRTC STUN/TURN ICE servers for an existing meeting room.

    TURN credentials are issued only for a real room code, so they cannot
    be harvested from a public endpoint and drain the relay quota.
    """
    clean_code = _normalize_code(room_code)
    if session_manager.get_room(clean_code) is None:
        meeting = await db.scalar(select(Meeting).where(Meeting.room_code == clean_code))
        if meeting is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Meeting room not found.",
            )
    servers: list[dict] = [
        {"urls": "stun:stun.l.google.com:19302"},
        {"urls": "stun:stun1.l.google.com:19302"},
    ]
    turn_url = settings.TURN_URL.strip()
    if turn_url:
        urls = (
            [
                "turn:global.relay.metered.ca:80",
                "turn:global.relay.metered.ca:80?transport=tcp",
                "turn:global.relay.metered.ca:443",
                "turns:global.relay.metered.ca:443?transport=tcp",
            ]
            if "global.relay.metered.ca" in turn_url
            else turn_url
        )
        servers.append(
            {
                "urls": urls,
                "username": settings.TURN_USERNAME.strip(),
                "credential": settings.TURN_CREDENTIAL.strip(),
            }
        )
    return {"iceServers": servers}


@router.post("", response_model=MeetingResponse, status_code=status.HTTP_201_CREATED)
async def create_meeting(
    payload: MeetingCreate,
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Create a new meeting room and register the host."""
    code = _normalize_code(payload.room_code) if payload.room_code else ""
    if code:
        existing = await db.scalar(select(Meeting).where(Meeting.room_code == code))
        if existing:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Meeting code '{code}' already exists.",
            )
    else:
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

    host_participant = Participant(
        meeting_id=meeting.id,
        username=payload.host_name,
        language=payload.language,
    )
    db.add(host_participant)
    await db.commit()
    await db.refresh(meeting)

    # Initialize live RoomSession with host token and settings
    room = session_manager.get_or_create_room(code, host_name=payload.host_name)
    if payload.title:
        room.settings.title = payload.title.strip()
    if payload.agenda:
        room.settings.agenda = payload.agenda.strip()
    if payload.scheduled_time:
        room.settings.scheduled_time = payload.scheduled_time.strip()
    room.log_action(payload.host_name, "created_meeting", code)

    return {
        "id": meeting.id,
        "room_code": meeting.room_code,
        "host_name": meeting.host_name,
        "created_at": meeting.created_at,
        "ended_at": meeting.ended_at,
        "participants": [
            {
                "id": p.id,
                "meeting_id": p.meeting_id,
                "username": p.username,
                "language": p.language,
                "joined_at": p.joined_at,
                "left_at": p.left_at,
                "role": "host",
                "status": "joined",
            }
            for p in meeting.participants
        ],
        "host_token": room.host_token,
        "settings": room.settings.to_public_dict(include_passcode=True),
    }


@router.get("/{room_code}", response_model=MeetingResponse)
async def get_meeting(
    room_code: str,
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Get active meeting details, including participant list and public settings."""
    clean_code = _normalize_code(room_code)
    meeting = await db.scalar(select(Meeting).where(Meeting.room_code == clean_code))

    if not meeting:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Meeting room '{clean_code}' not found.",
        )

    room = session_manager.get_room(clean_code)
    if meeting.ended_at is not None or (room and room.ended):
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail=f"Meeting room '{clean_code}' has already ended.",
        )

    return {
        "id": meeting.id,
        "room_code": meeting.room_code,
        "host_name": meeting.host_name,
        "created_at": meeting.created_at,
        "ended_at": meeting.ended_at,
        "participants": meeting.participants,
        "settings": room.settings.to_public_dict(include_passcode=False) if room else None,
    }


@router.post("/{room_code}/join", response_model=ParticipantResponse)
async def join_meeting(
    room_code: str,
    payload: ParticipantJoin,
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Join an active meeting room with chosen target language and optional passcode."""
    clean_code = _normalize_code(room_code)
    meeting = await db.scalar(select(Meeting).where(Meeting.room_code == clean_code))

    if not meeting or meeting.ended_at is not None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Meeting room '{clean_code}' is not active.",
        )

    room = session_manager.get_room(clean_code)
    if room and room.ended:
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail=f"Meeting room '{clean_code}' has already ended.",
        )

    if room:
        if payload.username.lower() in room.banned_names:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You have been removed from this meeting.",
            )
        if room.settings.locked:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Meeting is locked by the host.",
            )
        if room.settings.require_passcode and (payload.passcode or "").strip() != room.settings.passcode:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Invalid meeting passcode.",
            )

    max_cap = room.settings.max_participants if room else MAX_PARTICIPANTS_PER_ROOM
    active_participants = [p for p in meeting.participants if p.left_at is None]
    if len(active_participants) >= max_cap:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Meeting room is full (maximum {max_cap} participants).",
        )

    participant = Participant(
        meeting_id=meeting.id,
        username=payload.username,
        language=payload.language,
    )
    db.add(participant)
    await db.commit()
    await db.refresh(participant)

    join_status = "waiting" if (room and room.settings.waiting_room) else "joined"
    if room and join_status == "waiting":
        room.waiting[str(participant.id)] = {
            "peer_id": str(participant.id),
            "username": payload.username,
            "language": payload.language,
            "requested_at": utc_now().isoformat(),
        }

    return {
        "id": participant.id,
        "meeting_id": participant.meeting_id,
        "username": participant.username,
        "language": participant.language,
        "joined_at": participant.joined_at,
        "left_at": participant.left_at,
        "role": "member",
        "status": join_status,
    }


@router.post("/{room_code}/leave")
async def leave_meeting(
    room_code: str,
    payload: ParticipantLeave,
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Mark a participant as left from the meeting room."""
    clean_code = _normalize_code(room_code)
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


def _verify_host_access(room_code: str, host_token: str | None) -> object:
    room = session_manager.get_room(room_code)
    if not room:
        raise HTTPException(status_code=404, detail="Active meeting session not found.")
    if not host_token or host_token != room.host_token:
        raise HTTPException(status_code=403, detail="Host authorization required.")
    return room


@router.get("/{room_code}/host-state")
async def get_host_state(
    room_code: str,
    x_host_token: str | None = Header(default=None),
    token: str | None = Query(default=None),
) -> dict:
    """Return full host-only live state for a meeting."""
    room = _verify_host_access(room_code, x_host_token or token)
    return room.snapshot(for_host=True)


@router.get("/{room_code}/attendance/csv", response_class=PlainTextResponse)
async def export_attendance_csv(
    room_code: str,
    x_host_token: str | None = Header(default=None),
    token: str | None = Query(default=None),
) -> PlainTextResponse:
    """Export attendance report as CSV."""
    room = _verify_host_access(room_code, x_host_token or token)
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Peer ID", "Username", "Role", "Joined At", "Left At", "Duration (sec)"])
    for row in room.attendance:
        writer.writerow([
            row.get("peer_id", ""),
            row.get("username", ""),
            row.get("role", "member"),
            row.get("joined_at", ""),
            row.get("left_at") or "Still in meeting",
            row.get("duration_sec", 0),
        ])
    return PlainTextResponse(
        content=buf.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="attendance-{room.room_code}.csv"'},
    )


@router.get("/{room_code}/poll/export")
async def export_poll_results(
    room_code: str,
    x_host_token: str | None = Header(default=None),
    token: str | None = Query(default=None),
) -> dict:
    """Export current or last poll results."""
    room = _verify_host_access(room_code, x_host_token or token)
    if not room.poll:
        raise HTTPException(status_code=404, detail="No poll data available.")
    return room.public_poll()


@router.get("/{room_code}/transcripts", response_model=list[TranscriptResponse])
async def get_meeting_transcripts(
    room_code: str,
    db: AsyncSession = Depends(get_db),
) -> list[Transcript]:
    """Retrieve full transcript logs and translation timings for a meeting."""
    clean_code = _normalize_code(room_code)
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
    clean_code = _normalize_code(room_code)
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


@router.get("/{room_code}/export/txt", response_class=PlainTextResponse)
async def export_transcript_txt(
    room_code: str,
    db: AsyncSession = Depends(get_db),
) -> str:
    """Export formatted plain-text conversation script of the meeting."""
    clean_code = _normalize_code(room_code)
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
