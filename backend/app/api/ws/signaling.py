# VoxBabel Backend — WebRTC Signaling WebSocket
"""
Handles WebRTC signaling:
- SDP Offer / Answer exchange between peers
- ICE candidate relay
- Participant presence (peer_joined, peer_left, room_peers)
"""

import logging

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect

from app.core.session import session_manager
from app.schemas.ws_messages import WSMessageType

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/ws", tags=["signaling"])


@router.websocket("/signaling/{room_code}")
async def websocket_signaling(
    websocket: WebSocket,
    room_code: str,
    peer_id: str = Query(...),
    username: str = Query("Participant"),
    language: str = Query("en"),
) -> None:
    """WebRTC signaling and presence channel for a meeting room."""
    clean_code = room_code.strip().upper()
    await websocket.accept()

    room = session_manager.get_or_create_room(clean_code)

    # 1. Register peer in room session
    session_manager.register_peer(
        room_code=clean_code,
        peer_id=peer_id,
        username=username,
        language=language,
        signaling_ws=websocket,
    )

    # 2. Inform the newly joined peer of all existing peers in the room
    existing_peers = [
        {"peer_id": p.peer_id, "username": p.username, "language": p.target_language}
        for pid, p in room.peers.items()
        if pid != peer_id
    ]
    await websocket.send_json(
        {
            "type": WSMessageType.ROOM_PEERS.value,
            "room_code": clean_code,
            "peers": existing_peers,
        }
    )

    # 3. Broadcast to existing peers that a new peer joined
    await session_manager.broadcast_signaling(
        room_code=clean_code,
        message={
            "type": WSMessageType.PEER_JOINED.value,
            "room_code": clean_code,
            "peer_id": peer_id,
            "username": username,
            "language": language,
        },
        exclude_peer_id=peer_id,
    )

    try:
        while True:
            data = await websocket.receive_json()
            msg_type = data.get("type")

            if msg_type in (
                WSMessageType.OFFER.value,
                WSMessageType.ANSWER.value,
                WSMessageType.ICE_CANDIDATE.value,
            ):
                to_peer_id = data.get("to_peer_id")
                if to_peer_id:
                    data["from_peer_id"] = peer_id
                    data["room_code"] = clean_code
                    await session_manager.send_signaling_to(clean_code, to_peer_id, data)

            elif msg_type == WSMessageType.LANGUAGE_UPDATE.value:
                new_lang = data.get("target_lang", "en")
                session_manager.update_language(clean_code, peer_id, new_lang)

            elif msg_type == WSMessageType.PING.value:
                await websocket.send_json({"type": WSMessageType.PONG.value})

    except WebSocketDisconnect:
        logger.info("Signaling socket disconnected for peer %s in room %s", peer_id, clean_code)
    except Exception as exc:
        logger.warning("Signaling error for peer %s: %s", peer_id, exc)
    finally:
        session_manager.remove_peer(clean_code, peer_id)
        # Notify other peers in room of departure
        await session_manager.broadcast_signaling(
            room_code=clean_code,
            message={
                "type": WSMessageType.PEER_LEFT.value,
                "room_code": clean_code,
                "peer_id": peer_id,
            },
        )
