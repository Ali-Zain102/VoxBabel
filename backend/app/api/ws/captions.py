# VoxBabel Backend — Captions Delivery WebSocket
"""
Dedicated WebSocket endpoint for streaming translated live captions
to listeners or display screens.
"""

import logging

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect

from app.core.session import session_manager

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/ws", tags=["captions"])


@router.websocket("/captions/{room_code}")
async def websocket_captions(
    websocket: WebSocket,
    room_code: str,
    peer_id: str = Query(...),
    username: str = Query("Listener"),
    language: str = Query("en"),
) -> None:
    """Delivers live translated captions in real time to the listener."""
    clean_code = room_code.strip().upper()
    await websocket.accept()

    peer = session_manager.register_peer(
        room_code=clean_code,
        peer_id=peer_id,
        username=username,
        language=language,
        caption_ws=websocket,
    )

    try:
        while True:
            data = await websocket.receive_json()
            if data.get("type") == "language_update":
                new_lang = data.get("target_lang", "en")
                peer.target_language = new_lang
                logger.info("Caption language updated to %s for %s", new_lang, username)
            elif data.get("type") == "ping":
                await websocket.send_json({"type": "pong"})

    except WebSocketDisconnect:
        logger.info("Caption stream disconnected for %s in room %s", username, clean_code)
    except Exception as exc:
        logger.warning("Caption socket error for %s: %s", username, exc)
