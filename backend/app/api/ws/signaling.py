# VoxBabel Backend — WebRTC Signaling & Live Sync WebSocket
"""
Handles WebRTC signaling and real-time room synchronization:
- SDP Offer / Answer exchange and ICE candidate relay
- Participant presence, live mic/cam/hand/share/speaking/spotlight state
- Chat, reactions, polls, waiting room, breakout rooms, recording notices
- Server-side verification of all host/co-host actions and participant permissions
"""

import asyncio
import logging
import secrets
import time
from datetime import datetime, timezone

from typing import Any

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect

from app.core.session import ConnectedPeer, RoomSession, session_manager
from app.schemas.ws_messages import WSMessageType

UTC = timezone.utc  # noqa: UP017 - Python 3.10 compat (HF Space)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/ws", tags=["signaling"])

SOLO_TIMEOUT_SEC = 300  # 5 minutes when alone in meeting


def _real_peers(room: RoomSession) -> list[ConnectedPeer]:
    return [p for pid, p in room.peers.items() if not pid.endswith("-hostctl")]


async def _transfer_host(room: RoomSession, new_host: ConnectedPeer, actor_name: str) -> None:
    for p in room.peers.values():
        if p.role == "host" and p.peer_id != new_host.peer_id:
            p.role = "member"
    new_host.role = "host"
    room.host_name = new_host.username
    room.log_action(actor_name, "handover_host", new_host.username)
    await session_manager.send_signaling_to(
        room.room_code,
        new_host.peer_id,
        {"type": WSMessageType.HOST_TRANSFERRED.value, "host_token": room.host_token},
    )
    await session_manager.broadcast_signaling(
        room.room_code,
        {"type": WSMessageType.ROOM_STATE.value, "state": room.snapshot(for_host=False)},
    )


async def _watch_solo_timeout(room_code: str) -> None:
    try:
        while True:
            await asyncio.sleep(5)
            room = session_manager.get_room(room_code)
            if not room or room.ended or room.solo_deadline is None:
                if room:
                    room.solo_watcher_active = False
                return
            if len(_real_peers(room)) != 1:
                room.solo_deadline = None
                room.solo_watcher_active = False
                return
            if time.time() >= room.solo_deadline:
                room.ended = True
                room.solo_deadline = None
                room.solo_watcher_active = False
                room.log_action("System", "solo_timeout_ended", room.room_code)
                await session_manager.broadcast_signaling(
                    room.room_code,
                    {
                        "type": WSMessageType.MEETING_ENDED.value,
                        "reason": "Meeting ended automatically after being alone past the time limit.",
                    },
                )
                return
    except Exception as exc:
        logger.debug("Solo watcher stopped for %s: %s", room_code, exc)


async def _sync_solo_timer(room: RoomSession) -> None:
    real = _real_peers(room)
    if len(real) == 1 and not room.ended:
        if room.solo_deadline is None:
            room.solo_deadline = time.time() + SOLO_TIMEOUT_SEC
        if not room.solo_watcher_active:
            room.solo_watcher_active = True
            asyncio.create_task(_watch_solo_timeout(room.room_code))
    else:
        room.solo_deadline = None
    await session_manager.broadcast_signaling(
        room.room_code,
        {"type": WSMessageType.SOLO_TIMER.value, "deadline": room.solo_deadline},
    )


def _utc_iso() -> str:
    return datetime.now(UTC).isoformat()


def _is_privileged(room: RoomSession, peer_id: str, host_token: str | None) -> bool:
    if host_token and host_token == room.host_token:
        return True
    peer = room.get_peer(peer_id)
    return bool(peer and peer.role in ("host", "cohost"))


def _is_host_only(room: RoomSession, peer_id: str, host_token: str | None) -> bool:
    if host_token and host_token == room.host_token:
        return True
    peer = room.get_peer(peer_id)
    return bool(peer and peer.role == "host")


async def _send_error(ws: WebSocket, detail: str) -> None:
    try:
        await ws.send_json({"type": WSMessageType.ERROR.value, "detail": detail})
    except Exception as exc:
        logger.debug("Failed sending WS error: %s", exc)


async def _handle_state_update(
    room: RoomSession,
    peer_id: str,
    data: dict[str, Any],
    ws: WebSocket,
) -> None:
    peer = room.get_peer(peer_id)
    if not peer:
        return
    is_priv = peer.role in ("host", "cohost")
    s = room.settings
    changed: dict[str, Any] = {}

    if "mic" in data:
        want = bool(data["mic"])
        if want and not peer.mic and not is_priv and not s.allow_unmute_self:
            await _send_error(ws, "Host has disabled self-unmute. Request to unmute instead.")
            return
        peer.mic = want
        changed["mic"] = want

    if "cam" in data:
        want = bool(data["cam"])
        if want and not is_priv and not s.allow_video:
            await _send_error(ws, "Host has disabled participant video.")
            return
        peer.cam = want
        changed["cam"] = want

    if "hand" in data:
        want = bool(data["hand"])
        if want and not is_priv and not s.allow_react:
            await _send_error(ws, "Host has disabled reactions and raised hands.")
            return
        peer.hand = want
        changed["hand"] = want
        if want:
            room.requests.append({
                "id": secrets.token_hex(4),
                "peer_id": peer.peer_id,
                "username": peer.username,
                "type": "hand",
                "timestamp": _utc_iso(),
            })
            await session_manager.broadcast_hosts(
                room.room_code,
                {"type": WSMessageType.HOST_REQUEST.value, "requests": room.requests[-20:]},
            )

    if "share" in data:
        want = bool(data["share"])
        if want and not is_priv:
            if s.who_can_share == "host_only" or (s.who_can_share == "host_cohost" and not is_priv):
                await _send_error(ws, "Only the host can share their screen right now.")
                return
            current_shares = sum(1 for p in room.peers.values() if p.share and p.peer_id != peer_id)
            if current_shares >= s.max_screens:
                await _send_error(ws, f"Maximum {s.max_screens} shared screens reached.")
                return
        peer.share = want
        peer.screen_stream_id = data.get("screen_stream_id") if want else None
        changed["share"] = want
        changed["screen_stream_id"] = peer.screen_stream_id

    if "speaking" in data:
        want = bool(data["speaking"])
        if peer.speaking != want:
            peer.speaking = want
            changed["speaking"] = want

    if "username" in data and isinstance(data["username"], str):
        new_name = data["username"].strip()[:24]
        if new_name and new_name != peer.username:
            if not is_priv and not s.allow_rename:
                await _send_error(ws, "Host has disabled self-renaming.")
                return
            peer.username = new_name
            changed["username"] = new_name

    if changed:
        await session_manager.broadcast_signaling(
            room.room_code,
            {
                "type": WSMessageType.PEER_UPDATED.value,
                "peer_id": peer_id,
                "peer": peer.to_public_dict(),
            },
        )


async def _handle_host_action(
    room: RoomSession,
    actor_id: str,
    host_token: str | None,
    data: dict[str, Any],
    ws: WebSocket,
) -> None:
    if not _is_privileged(room, actor_id, host_token):
        await _send_error(ws, "Host or co-host permission required.")
        return

    actor_peer = room.get_peer(actor_id)
    actor_name = actor_peer.username if actor_peer else (room.host_name or "Host")
    action = data.get("action")
    target_id = data.get("target_peer_id")
    code = room.room_code

    if action == "mute" and target_id:
        target = room.get_peer(target_id)
        if target:
            target.mic = False
            room.log_action(actor_name, "muted", target.username)
            await session_manager.broadcast_signaling(
                code,
                {"type": WSMessageType.PEER_UPDATED.value, "peer_id": target_id, "peer": target.to_public_dict()},
            )

    elif action == "mute_all":
        for pid, p in room.peers.items():
            if pid != actor_id and p.role != "host":
                p.mic = False
        room.log_action(actor_name, "muted_all", "All participants")
        await session_manager.broadcast_signaling(
            code,
            {"type": WSMessageType.ROOM_STATE.value, "state": room.snapshot(for_host=False)},
        )

    elif action == "ask_unmute" and target_id:
        await session_manager.send_signaling_to(
            code,
            target_id,
            {"type": WSMessageType.HOST_ACTION.value, "action": "ask_unmute", "from": actor_name},
        )

    elif action == "stop_video" and target_id:
        target = room.get_peer(target_id)
        if target:
            target.cam = False
            room.log_action(actor_name, "stopped_video", target.username)
            await session_manager.broadcast_signaling(
                code,
                {"type": WSMessageType.PEER_UPDATED.value, "peer_id": target_id, "peer": target.to_public_dict()},
            )

    elif action == "ask_video" and target_id:
        await session_manager.send_signaling_to(
            code,
            target_id,
            {"type": WSMessageType.HOST_ACTION.value, "action": "ask_video", "from": actor_name},
        )

    elif action == "lower_hands":
        for p in room.peers.values():
            p.hand = False
        room.requests = [r for r in room.requests if r.get("type") != "hand"]
        room.log_action(actor_name, "lowered_hands", "All")
        await session_manager.broadcast_signaling(
            code,
            {"type": WSMessageType.ROOM_STATE.value, "state": room.snapshot(for_host=False)},
        )

    elif action == "spotlight" and target_id:
        target = room.get_peer(target_id)
        if target:
            new_spot = not target.spotlight
            for p in room.peers.values():
                p.spotlight = False
            target.spotlight = new_spot
            room.log_action(actor_name, "spotlight" if new_spot else "unspotlight", target.username)
            await session_manager.broadcast_signaling(
                code,
                {"type": WSMessageType.ROOM_STATE.value, "state": room.snapshot(for_host=False)},
            )

    elif action == "set_cohost" and target_id:
        if not _is_host_only(room, actor_id, host_token):
            await _send_error(ws, "Only the main host can assign co-hosts.")
            return
        target = room.get_peer(target_id)
        if target and target.role != "host":
            new_role = "member" if target.role == "cohost" else "cohost"
            if new_role == "cohost":
                # Enforce at most 1 co-host at a time
                for p in room.peers.values():
                    if p.role == "cohost" and p.peer_id != target_id:
                        p.role = "member"
            target.role = new_role
            room.log_action(actor_name, f"role_{target.role}", target.username)
            await session_manager.broadcast_signaling(
                code,
                {"type": WSMessageType.ROOM_STATE.value, "state": room.snapshot(for_host=False)},
            )

    elif action == "rename" and target_id:
        new_name = str(data.get("username", "")).strip()[:24]
        target = room.get_peer(target_id)
        if target and new_name:
            old = target.username
            target.username = new_name
            room.log_action(actor_name, "renamed", f"{old} -> {new_name}")
            await session_manager.broadcast_signaling(
                code,
                {"type": WSMessageType.PEER_UPDATED.value, "peer_id": target_id, "peer": target.to_public_dict()},
            )

    elif action == "chat_block" and target_id:
        target = room.get_peer(target_id)
        if target and target.role != "host":
            target.chat_blocked = not target.chat_blocked
            room.log_action(actor_name, "chat_block" if target.chat_blocked else "chat_unblock", target.username)
            await session_manager.broadcast_signaling(
                code,
                {"type": WSMessageType.PEER_UPDATED.value, "peer_id": target_id, "peer": target.to_public_dict()},
            )

    elif action == "remove" and target_id:
        target = room.get_peer(target_id)
        if target and target.role != "host":
            ban = bool(data.get("ban", True))
            if ban:
                room.banned_names.add(target.username.lower())
                room.banned_peer_ids.add(target_id)
            room.log_action(actor_name, "banned" if ban else "removed", target.username)
            await session_manager.send_signaling_to(
                code,
                target_id,
                {"type": WSMessageType.REMOVED.value, "reason": "Removed by host", "banned": ban},
            )
            session_manager.remove_peer(code, target_id)
            await session_manager.broadcast_signaling(
                code,
                {"type": WSMessageType.PEER_LEFT.value, "room_code": code, "peer_id": target_id},
            )

    elif action == "admit" and target_id:
        waiting_user = room.waiting.pop(target_id, None)
        if waiting_user:
            room.admitted_peers.add(target_id)
            room.log_action(actor_name, "admitted", waiting_user["username"])
            await session_manager.send_signaling_to(
                code,
                target_id,
                {"type": WSMessageType.WAITING_STATUS.value, "status": "admitted"},
            )

    elif action == "deny" and target_id:
        waiting_user = room.waiting.pop(target_id, None)
        if waiting_user:
            room.log_action(actor_name, "denied", waiting_user["username"])
            await session_manager.send_signaling_to(
                code,
                target_id,
                {"type": WSMessageType.WAITING_STATUS.value, "status": "denied"},
            )

    elif action == "admit_all":
        for pid, w in list(room.waiting.items()):
            room.admitted_peers.add(pid)
            await session_manager.send_signaling_to(
                code,
                pid,
                {"type": WSMessageType.WAITING_STATUS.value, "status": "admitted"},
            )
        room.waiting.clear()
        room.log_action(actor_name, "admitted_all", "Waiting room")

    elif action == "update_settings":
        patch = data.get("settings") or {}
        for k, v in patch.items():
            if hasattr(room.settings, k) and k != "passcode":
                setattr(room.settings, k, v)
        room.log_action(actor_name, "updated_settings", ", ".join(patch.keys()))
        await session_manager.broadcast_signaling(
            code,
            {
                "type": WSMessageType.SETTINGS_UPDATED.value,
                "settings": room.settings.to_public_dict(include_passcode=False),
            },
        )
        await session_manager.broadcast_hosts(
            code,
            {
                "type": WSMessageType.SETTINGS_UPDATED.value,
                "settings": room.settings.to_public_dict(include_passcode=True),
            },
        )

    elif action == "regen_passcode":
        room.settings.passcode = "".join(str(secrets.randbelow(10)) for _ in range(6))
        room.log_action(actor_name, "regenerated_passcode", "")
        await session_manager.broadcast_hosts(
            code,
            {
                "type": WSMessageType.SETTINGS_UPDATED.value,
                "settings": room.settings.to_public_dict(include_passcode=True),
            },
        )

    elif action == "recording":
        rec_action = data.get("state")
        rec = room.recording
        if rec_action == "start":
            rec["status"] = "on"
            rec["started_at"] = time.time()
            rec["elapsed_sec"] = 0
            rec["started_by"] = actor_name
            room.log_action(actor_name, "recording_started", "")
        elif rec_action == "pause" and rec["status"] == "on":
            rec["elapsed_sec"] += int(time.time() - (rec["started_at"] or time.time()))
            rec["status"] = "paused"
            room.log_action(actor_name, "recording_paused", "")
        elif rec_action == "resume" and rec["status"] == "paused":
            rec["started_at"] = time.time()
            rec["status"] = "on"
            room.log_action(actor_name, "recording_resumed", "")
        elif rec_action == "stop" and rec["status"] != "idle":
            total_sec = rec["elapsed_sec"]
            if rec["status"] == "on" and rec["started_at"]:
                total_sec += int(time.time() - rec["started_at"])
            rec["saved"].append({
                "id": secrets.token_hex(4),
                "duration_sec": total_sec,
                "ended_at": _utc_iso(),
                "started_by": rec["started_by"],
            })
            rec["status"] = "idle"
            rec["started_at"] = None
            rec["elapsed_sec"] = 0
            room.log_action(actor_name, "recording_stopped", f"{total_sec}s")
        await session_manager.broadcast_signaling(
            code,
            {"type": WSMessageType.RECORDING_UPDATED.value, "recording": rec},
        )

    elif action == "breakout_create":
        count = max(2, min(8, int(data.get("count", 2))))
        members = [p for p in room.peers.values() if p.role != "host"]
        rooms_list = [{"id": f"br-{i+1}", "name": f"Room {i+1}", "members": []} for i in range(count)]
        for i, p in enumerate(members):
            rooms_list[i % count]["members"].append({"peer_id": p.peer_id, "username": p.username})
        room.breakout_rooms = rooms_list
        room.breakouts_open = False
        room.log_action(actor_name, "breakout_created", f"{count} rooms")
        await session_manager.broadcast_signaling(
            code,
            {
                "type": WSMessageType.BREAKOUT_UPDATED.value,
                "breakout_rooms": room.breakout_rooms,
                "breakouts_open": room.breakouts_open,
                "breakout_ends_at": room.breakout_ends_at,
            },
        )

    elif action == "breakout_open":
        duration_min = int(data.get("duration_min", 15))
        room.breakouts_open = True
        room.breakout_ends_at = time.time() + duration_min * 60 if duration_min > 0 else None
        for br in room.breakout_rooms:
            for m in br["members"]:
                p = room.get_peer(m["peer_id"])
                if p:
                    p.breakout_room = br["name"]
        room.log_action(actor_name, "breakout_opened", f"{duration_min}m")
        await session_manager.broadcast_signaling(
            code,
            {
                "type": WSMessageType.BREAKOUT_UPDATED.value,
                "breakout_rooms": room.breakout_rooms,
                "breakouts_open": True,
                "breakout_ends_at": room.breakout_ends_at,
            },
        )

    elif action == "breakout_close":
        room.breakouts_open = False
        room.breakout_ends_at = None
        for p in room.peers.values():
            p.breakout_room = None
        room.log_action(actor_name, "breakout_closed", "")
        await session_manager.broadcast_signaling(
            code,
            {
                "type": WSMessageType.BREAKOUT_UPDATED.value,
                "breakout_rooms": room.breakout_rooms,
                "breakouts_open": False,
                "breakout_ends_at": None,
            },
        )

    elif action == "breakout_broadcast":
        msg = str(data.get("message", "")).strip()
        if msg:
            room.log_action(actor_name, "breakout_broadcast", msg)
            await session_manager.broadcast_signaling(
                code,
                {"type": WSMessageType.BREAKOUT_BROADCAST.value, "message": msg, "from": actor_name},
            )

    elif action == "poll_launch":
        q = str(data.get("question", "")).strip()
        opts = [str(o).strip() for o in (data.get("options") or []) if str(o).strip()][:4]
        if q and len(opts) >= 2:
            room.poll = {
                "id": secrets.token_hex(4),
                "question": q,
                "options": opts,
                "votes": {},
                "anonymous": bool(data.get("anonymous", False)),
                "active": True,
            }
            room.log_action(actor_name, "poll_launched", q)
            await session_manager.broadcast_signaling(
                code,
                {"type": WSMessageType.POLL_UPDATE.value, "poll": room.public_poll()},
            )

    elif action == "poll_end":
        if room.poll:
            room.poll["active"] = False
            room.log_action(actor_name, "poll_ended", room.poll["question"])
            await session_manager.broadcast_signaling(
                code,
                {"type": WSMessageType.POLL_UPDATE.value, "poll": room.public_poll()},
            )

    elif action == "handover_host" and target_id:
        if not _is_host_only(room, actor_id, host_token):
            await _send_error(ws, "Only the current host can hand over host control.")
            return
        target = room.get_peer(target_id)
        if target:
            await _transfer_host(room, target, actor_name)

    elif action == "leave_as_host":
        if not _is_host_only(room, actor_id, host_token):
            await _send_error(ws, "Only the host can perform host leave.")
            return
        others = [p for p in _real_peers(room) if p.peer_id != actor_id]
        if not others:
            room.ended = True
            room.log_action(actor_name, "ended_meeting_alone", code)
            await session_manager.broadcast_signaling(
                code,
                {"type": WSMessageType.MEETING_ENDED.value, "ended_by": actor_name},
            )
            return
        chosen = room.get_peer(target_id) if target_id else None
        if not chosen:
            chosen = next((p for p in others if p.role == "cohost"), None)
        if not chosen:
            await _send_error(ws, "Assign a co-host or select a new host before leaving.")
            return
        await _transfer_host(room, chosen, actor_name)

    elif action == "end_meeting":
        if not _is_host_only(room, actor_id, host_token):
            await _send_error(ws, "Only the host can end the meeting for everyone.")
            return
        room.ended = True
        room.solo_deadline = None
        room.log_action(actor_name, "ended_meeting", code)
        await session_manager.broadcast_signaling(
            code,
            {"type": WSMessageType.MEETING_ENDED.value, "ended_by": actor_name},
        )


@router.websocket("/signaling/{room_code}")
async def websocket_signaling(
    websocket: WebSocket,
    room_code: str,
    peer_id: str = Query(...),
    username: str = Query("Participant"),
    language: str = Query("en"),
    voice_gender: str = Query("female"),
    host_token: str | None = Query(default=None),
) -> None:
    """WebRTC signaling, presence, and live meeting sync channel."""
    clean_code = room_code.strip().upper()
    if language not in ("en", "ur"):  # testing lock: English + Urdu only
        language = "en"
    await websocket.accept()

    room = session_manager.get_or_create_room(clean_code)

    # Check if meeting ended or peer is banned
    if room.ended:
        await websocket.send_json({"type": WSMessageType.MEETING_ENDED.value})
        await websocket.close(code=4001)
        return

    if peer_id in room.banned_peer_ids or username.lower() in room.banned_names:
        await websocket.send_json({"type": WSMessageType.REMOVED.value, "banned": True})
        await websocket.close(code=4003)
        return

    is_host_conn = bool(host_token and host_token == room.host_token)
    has_existing_host = any(p.role == "host" and p.peer_id != peer_id for p in _real_peers(room))
    role = "host" if (is_host_conn and not has_existing_host) else None

    # Register peer
    peer = session_manager.register_peer(
        room_code=clean_code,
        peer_id=peer_id,
        username=username,
        language=language,
        signaling_ws=websocket,
        role=role,
    )
    if voice_gender in ("male", "female"):
        peer.voice_gender = voice_gender

    # Inform newly joined peer of existing peers (WebRTC compatibility)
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

    # Send full live room state snapshot
    await websocket.send_json(
        {
            "type": WSMessageType.ROOM_STATE.value,
            "state": room.snapshot(for_host=peer.role in ("host", "cohost")),
            "self_role": peer.role,
        }
    )

    # Broadcast to existing peers that a new peer joined
    await session_manager.broadcast_signaling(
        room_code=clean_code,
        message={
            "type": WSMessageType.PEER_JOINED.value,
            "room_code": clean_code,
            "peer_id": peer_id,
            "username": peer.username,
            "language": language,
            "peer": peer.to_public_dict(),
        },
        exclude_peer_id=peer_id,
    )
    await _sync_solo_timer(room)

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
                if new_lang in ("en", "ur"):  # testing lock: English + Urdu only
                    session_manager.update_language(clean_code, peer_id, new_lang)
                if "voice_gender" in data and data["voice_gender"] in ("male", "female"):
                    peer.voice_gender = data["voice_gender"]

            elif msg_type == WSMessageType.STATE_UPDATE.value:
                await _handle_state_update(room, peer_id, data, websocket)

            elif msg_type == WSMessageType.CHAT_SEND.value:
                s = room.settings
                is_priv = peer.role in ("host", "cohost")
                if peer.chat_blocked:
                    await _send_error(websocket, "You have been blocked from chatting.")
                    continue
                if s.who_can_chat == "no_one" and not is_priv:
                    await _send_error(websocket, "Chat is disabled by the host.")
                    continue
                if s.who_can_chat == "host_cohost" and not is_priv:
                    await _send_error(websocket, "Only hosts and co-hosts can send chat messages.")
                    continue
                text = str(data.get("text", "")).strip()[:1000]
                target_id = data.get("target_peer_id")
                if target_id and not s.allow_dm and not is_priv:
                    await _send_error(websocket, "Direct messages are disabled.")
                    continue
                if text:
                    msg_obj = {
                        "id": secrets.token_hex(6),
                        "sender_id": peer_id,
                        "sender_name": peer.username,
                        "text": text,
                        "target_id": target_id,
                        "timestamp": _utc_iso(),
                        "deleted": False,
                    }
                    room.chat_messages.append(msg_obj)
                    if target_id:
                        await session_manager.send_signaling_to(
                            clean_code, target_id, {"type": WSMessageType.CHAT_MESSAGE.value, "message": msg_obj}
                        )
                        await websocket.send_json({"type": WSMessageType.CHAT_MESSAGE.value, "message": msg_obj})
                    else:
                        await session_manager.broadcast_signaling(
                            clean_code, {"type": WSMessageType.CHAT_MESSAGE.value, "message": msg_obj}
                        )

            elif msg_type == WSMessageType.CHAT_DELETE.value:
                if not _is_privileged(room, peer_id, host_token):
                    await _send_error(websocket, "Host permission required to delete messages.")
                    continue
                mid = data.get("message_id")
                for m in room.chat_messages:
                    if m["id"] == mid:
                        m["deleted"] = True
                        m["text"] = "[Message deleted by host]"
                        break
                await session_manager.broadcast_signaling(
                    clean_code, {"type": WSMessageType.CHAT_DELETED.value, "message_id": mid}
                )

            elif msg_type == WSMessageType.REACTION.value:
                if not room.settings.allow_react and peer.role == "member":
                    await _send_error(websocket, "Reactions are disabled by the host.")
                    continue
                emoji = str(data.get("emoji", ""))[:8]
                if emoji:
                    await session_manager.broadcast_signaling(
                        clean_code,
                        {"type": WSMessageType.REACTION.value, "emoji": emoji, "sender_name": peer.username, "peer_id": peer_id},
                    )

            elif msg_type == WSMessageType.REQUEST_UNMUTE.value:
                room.requests.append({
                    "id": secrets.token_hex(4),
                    "peer_id": peer_id,
                    "username": peer.username,
                    "type": "unmute",
                    "timestamp": _utc_iso(),
                })
                await session_manager.broadcast_hosts(
                    clean_code, {"type": WSMessageType.HOST_REQUEST.value, "requests": room.requests[-20:]}
                )

            elif msg_type == WSMessageType.POLL_VOTE.value:
                if room.poll and room.poll.get("active"):
                    opt = data.get("option_index")
                    if isinstance(opt, int) and 0 <= opt < len(room.poll["options"]):
                        room.poll["votes"][peer_id] = opt
                        await session_manager.broadcast_signaling(
                            clean_code, {"type": WSMessageType.POLL_UPDATE.value, "poll": room.public_poll()}
                        )

            elif msg_type == WSMessageType.HOST_ACTION.value:
                await _handle_host_action(room, peer_id, host_token, data, websocket)

            elif msg_type == WSMessageType.EXTEND_SOLO_TIMER.value:
                if room.solo_deadline is not None and not room.ended:
                    room.solo_deadline = max(room.solo_deadline, time.time()) + SOLO_TIMEOUT_SEC
                    await session_manager.broadcast_signaling(
                        clean_code,
                        {"type": WSMessageType.SOLO_TIMER.value, "deadline": room.solo_deadline},
                    )

            elif msg_type == WSMessageType.PING.value:
                await websocket.send_json({"type": WSMessageType.PONG.value})

    except WebSocketDisconnect:
        logger.info("Signaling socket disconnected for peer %s in room %s", peer_id, clean_code)
    except Exception as exc:
        logger.warning("Signaling error for peer %s: %s", peer_id, exc)
    finally:
        was_host = peer.role == "host" and not peer_id.endswith("-hostctl")
        session_manager.remove_peer(clean_code, peer_id)
        await session_manager.broadcast_signaling(
            room_code=clean_code,
            message={
                "type": WSMessageType.PEER_LEFT.value,
                "room_code": clean_code,
                "peer_id": peer_id,
            },
        )
        # Auto-handover host on unexpected disconnect if others remain (after 3s grace period for reconnects)
        if was_host and not room.ended:
            await asyncio.sleep(3)
            if not room.ended and not any(p.role == "host" for p in _real_peers(room)):
                remaining = _real_peers(room)
                if remaining:
                    next_host = next((p for p in remaining if p.role == "cohost"), remaining[0])
                    await _transfer_host(room, next_host, peer.username)
        await _sync_solo_timer(room)
