# VoxBabel Backend — Audio Ingestion WebSocket
"""
Receives real-time microphone audio chunks from the speaker,
runs them through the AI translation pipeline, broadcasts
translated captions and TTS speech to listeners, and persists
transcripts into PostgreSQL.
"""

import asyncio
import base64
import json
import logging

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect
from sqlalchemy import select

from app.core.pipeline import run_pipeline
from app.core.session import session_manager
from app.db.connection import AsyncSessionLocal
from app.db.models import Meeting, Transcript
from app.providers import get_tts_provider

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/ws", tags=["audio"])

MAX_CHUNK_SIZE_BYTES = 512 * 1024  # 512 KB limit per packet


async def _persist_transcript_background(
    room_code: str,
    speaker_name: str,
    original_text: str,
    source_lang: str,
    translations: dict[str, str],
    timings: dict[str, float],
) -> None:
    """Persist pipeline transcript asynchronously into PostgreSQL."""
    try:
        async with AsyncSessionLocal() as session:
            stmt = select(Meeting).where(Meeting.room_code == room_code)
            res = await session.execute(stmt)
            meeting = res.scalar_one_or_none()
            if meeting:
                entry = Transcript(
                    meeting_id=meeting.id,
                    speaker_name=speaker_name,
                    original_text=original_text,
                    source_lang=source_lang,
                    translations=translations,
                    timings=timings,
                )
                session.add(entry)
                await session.commit()
    except Exception as err:
        logger.debug("Failed saving transcript to database: %s", err)


async def _synthesize_and_broadcast_tts(
    room_code: str,
    speaker_name: str,
    translations: dict[str, str],
) -> None:
    """Synthesize TTS audio in background for each requested (language, gender) pair."""
    if not translations:
        return
    room = session_manager.get_room(room_code)
    tts_provider = get_tts_provider()

    needed_pairs: set[tuple[str, str]] = set()
    if room:
        for peer in room.peers.values():
            lang = peer.target_language or "en"
            if lang in translations:
                needed_pairs.add((lang, peer.voice_gender or "female"))
    if not needed_pairs:
        needed_pairs = {(lang, "female") for lang in translations}

    async def _synth_one(lang: str, gender: str, text: str) -> tuple[str, str]:
        try:
            if "gender" in tts_provider.synthesize.__code__.co_varnames:
                audio_bytes = await tts_provider.synthesize(text, lang, gender=gender)
            else:
                audio_bytes = await tts_provider.synthesize(text, lang)
            return f"{lang}:{gender}", base64.b64encode(audio_bytes).decode("ascii")
        except Exception as err:
            logger.debug("Background TTS synthesis failed for %s (%s): %s", lang, gender, err)
            return f"{lang}:{gender}", ""

    results = await asyncio.gather(
        *(_synth_one(lang, gender, translations[lang]) for lang, gender in needed_pairs)
    )
    tts_audio = {key: b64 for key, b64 in results if b64}
    if tts_audio:
        await session_manager.broadcast_tts_audio(
            room_code=room_code,
            speaker_name=speaker_name,
            tts_audio=tts_audio,
        )


@router.websocket("/audio/{room_code}")
async def websocket_audio_ingest(
    websocket: WebSocket,
    room_code: str,
    peer_id: str = Query(...),
    speaker_name: str = Query("Speaker"),
) -> None:
    """Ingest live microphone audio, process via AI pipeline, broadcast captions & TTS, persist to DB."""
    clean_code = room_code.strip().upper()
    await websocket.accept()

    logger.info("Audio ingest stream connected for %s in room %s", speaker_name, clean_code)

    try:
        while True:
            # Check room session existence
            room = session_manager.get_room(clean_code)
            if not room:
                room = session_manager.create_room(clean_code)

            message = await websocket.receive()

            if message.get("type") == "websocket.disconnect":
                logger.info("Audio stream disconnect message received for %s", speaker_name)
                break

            audio_bytes: bytes = b""
            if message.get("bytes"):
                audio_bytes = message["bytes"]
            elif message.get("text"):
                try:
                    payload = json.loads(message["text"])
                    if "audio_base64" in payload:
                        audio_bytes = base64.b64decode(payload["audio_base64"])
                except Exception as decode_err:
                    logger.debug("Failed decoding audio payload: %s", decode_err)
                    continue

            if not audio_bytes or len(audio_bytes) > MAX_CHUNK_SIZE_BYTES:
                continue

            # Determine all target languages needed by listeners in this room.
            # Source language: host lock wins; otherwise trust the speaker's own
            # selected language so Whisper is not left auto-detecting (which
            # guesses Urdu as Icelandic/French/Spanish on the base model).
            target_langs = room.target_languages if room.settings.translate_captions else set()
            speaker = room.peers.get(peer_id)
            src_hint = (
                room.settings.spoken_language
                if room.settings.spoken_language != "auto"
                else (speaker.target_language if speaker else None)
            )

            # Run STT + MT first without blocking on TTS so captions arrive immediately
            pipeline_result = await run_pipeline(
                audio_chunk=audio_bytes,
                target_languages=target_langs,
                speaker_name=speaker_name,
                source_lang=src_hint,
                synthesize_speech=False,
                glossary=room.settings.glossary,
            )

            transcript = pipeline_result["transcript"]
            if transcript:
                logger.info("Recognized speech for %s: '%s'", speaker_name, transcript)
                # Deliver text captions immediately to listeners
                await session_manager.broadcast_caption(
                    room_code=clean_code,
                    speaker_name=speaker_name,
                    original_text=transcript,
                    source_lang=pipeline_result["source_lang"],
                    translations=pipeline_result["translations"],
                    timings=pipeline_result["timings"],
                )

                # Synthesize and stream TTS voice asynchronously in background
                if pipeline_result["translations"]:
                    asyncio.create_task(
                        _synthesize_and_broadcast_tts(
                            room_code=clean_code,
                            speaker_name=speaker_name,
                            translations=pipeline_result["translations"],
                        )
                    )

                # Persist to database in background
                asyncio.create_task(
                    _persist_transcript_background(
                        room_code=clean_code,
                        speaker_name=speaker_name,
                        original_text=transcript,
                        source_lang=pipeline_result["source_lang"],
                        translations=pipeline_result["translations"],
                        timings=pipeline_result["timings"],
                    )
                )

                # Return acknowledgment back to the speaker
                await websocket.send_json(
                    {
                        "type": "audio_processed",
                        "transcript": transcript,
                        "timings": pipeline_result["timings"],
                    }
                )

    except WebSocketDisconnect:
        logger.info("Audio stream disconnected for %s in room %s", speaker_name, clean_code)
    except Exception as exc:
        logger.warning("Audio ingest error for %s: %s", speaker_name, exc)
