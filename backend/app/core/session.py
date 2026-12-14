# VoxBabel Backend — Meeting Session Manager
"""
In-memory management of active meeting rooms, connected WebRTC peers,
host verification, room settings, live sync state, and caption delivery.
"""

import logging
import secrets
import time
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone

from typing import Any

from fastapi import WebSocket

UTC = timezone.utc  # noqa: UP017 - Python 3.10 compat (HF Space)

logger = logging.getLogger(__name__)

AVATAR_GRADIENTS = [
    "#4a5576,#2e3550",
    "#5a4f58,#3a3340",
    "#3f5560,#27373f",
    "#5c5648,#3a362c",
    "#4b4a64,#2f2e45",
    "#3f5a52,#27382f",
    "#4d5a4a,#2e3a2c",
    "#5a4a4a,#3a2e2e",
]


def _utc_iso() -> str:
    return datetime.now(UTC).isoformat()


def _gen_passcode() -> str:
    return "".join(str(secrets.randbelow(10)) for _ in range(6))


@dataclass
class RoomSettings:
    """Host-configurable live settings for a meeting room."""

    title: str = "VoxBabel Meeting"
    agenda: str = ""
    scheduled_time: str = ""
    passcode: str = field(default_factory=_gen_passcode)
    require_passcode: bool = False
    locked: bool = False
    waiting_room: bool = False
    allow_early_join: bool = True
    mute_on_enter: bool = False
    max_participants: int = 6
    duration_limit_min: int = 0
    who_can_share: str = "everyone"  # host_only | host_cohost | everyone
    max_screens: int = 4
    who_can_chat: str = "everyone"  # everyone | host_cohost | no_one
    allow_dm: bool = True
    allow_unmute_self: bool = True
    allow_video: bool = True
    allow_rename: bool = True
    allow_react: bool = True
    record_to: str = "device"  # device | cloud
    allow_participant_record: bool = False
    captions_enabled: bool = True
    spoken_language: str = "auto"
    translate_captions: bool = True
    target_language: str = "en"
    save_transcript: bool = True
    glossary: list[str] = field(default_factory=list)

    def to_public_dict(self, include_passcode: bool = False) -> dict[str, Any]:
        data = asdict(self)
        if not include_passcode:
            data.pop("passcode", None)
        return data


@dataclass
class ConnectedPeer:
    """Represents an active client connected to a room session."""

    peer_id: str
    username: str
    target_language: str
    voice_gender: str = "female"  # female | male
    role: str = "member"  # host | cohost | member
    mic: bool = True
    cam: bool = False
    hand: bool = False
    share: bool = False
    screen_stream_id: str | None = None
    spotlight: bool = False
    speaking: bool = False
    chat_blocked: bool = False
    breakout_room: str | None = None
    joined_at: str = field(default_factory=_utc_iso)
    bg: str = ""
    signaling_ws: WebSocket | None = None
    caption_ws: WebSocket | None = None
    audio_ws: WebSocket | None = None

    def to_public_dict(self) -> dict[str, Any]:
        return {
            "peer_id": self.peer_id,
            "username": self.username,
            "language": self.target_language,
            "voice_gender": self.voice_gender,
            "role": self.role,
            "mic": self.mic,
            "cam": self.cam,
            "hand": self.hand,
            "share": self.share,
            "screen_stream_id": self.screen_stream_id,
            "spotlight": self.spotlight,
            "speaking": self.speaking,
            "chat_blocked": self.chat_blocked,
            "breakout_room": self.breakout_room,
            "joined_at": self.joined_at,
            "bg": self.bg,
        }


@dataclass
class RoomSession:
    """Represents an in-memory active meeting room."""

    room_code: str
    host_name: str = ""
    host_token: str = field(default_factory=lambda: secrets.token_urlsafe(24))
    created_at: float = field(default_factory=time.time)
    ended: bool = False
    settings: RoomSettings = field(default_factory=RoomSettings)
    peers: dict[str, ConnectedPeer] = field(default_factory=dict)
    waiting: dict[str, dict[str, Any]] = field(default_factory=dict)
    admitted_peers: set[str] = field(default_factory=set)
    banned_names: set[str] = field(default_factory=set)
    banned_peer_ids: set[str] = field(default_factory=set)
    chat_messages: list[dict[str, Any]] = field(default_factory=list)
    poll: dict[str, Any] | None = None
    breakout_rooms: list[dict[str, Any]] = field(default_factory=list)
    breakouts_open: bool = False
    breakout_ends_at: float | None = None
    recording: dict[str, Any] = field(
        default_factory=lambda: {
            "status": "idle",
            "started_at": None,
            "elapsed_sec": 0,
            "started_by": None,
            "saved": [],
        }
    )
    action_log: list[dict[str, Any]] = field(default_factory=list)
    attendance: list[dict[str, Any]] = field(default_factory=list)
    requests: list[dict[str, Any]] = field(default_factory=list)
    solo_deadline: float | None = None
    solo_watcher_active: bool = False

    @property
    def target_languages(self) -> set[str]:
        """All unique target languages requested by listeners in this room."""
        return {p.target_language for p in self.peers.values() if p.target_language}

    def get_peer(self, peer_id: str) -> ConnectedPeer | None:
        return self.peers.get(peer_id)

    def log_action(self, actor: str, action: str, target: str = "") -> None:
        self.action_log.insert(
            0,
            {
                "id": secrets.token_hex(6),
                "actor": actor,
                "action": action,
                "target": target,
                "timestamp": _utc_iso(),
            },
        )
        if len(self.action_log) > 200:
            self.action_log = self.action_log[:200]

    def record_join_attendance(self, peer_id: str, username: str, role: str) -> None:
        for row in self.attendance:
            if row["peer_id"] == peer_id and row["left_at"] is None:
                return
        self.attendance.append(
            {
                "peer_id": peer_id,
                "username": username,
                "role": role,
                "joined_at": _utc_iso(),
                "joined_ts": time.time(),
                "left_at": None,
                "duration_sec": 0,
            }
        )

    def record_leave_attendance(self, peer_id: str) -> None:
        now_iso = _utc_iso()
        now_ts = time.time()
        for row in reversed(self.attendance):
            if row["peer_id"] == peer_id and row["left_at"] is None:
                row["left_at"] = now_iso
                row["duration_sec"] = max(0, int(now_ts - row["joined_ts"]))
                break

    def public_poll(self) -> dict[str, Any] | None:
        if not self.poll:
            return None
        counts = [0] * len(self.poll["options"])
        for idx in self.poll["votes"].values():
            if 0 <= idx < len(counts):
                counts[idx] += 1
        return {
            "id": self.poll["id"],
            "question": self.poll["question"],
            "options": self.poll["options"],
            "counts": counts,
            "total_votes": sum(counts),
            "anonymous": self.poll["anonymous"],
            "active": self.poll["active"],
            "voters": list(self.poll["votes"].keys()),
        }

    def snapshot(self, for_host: bool = False) -> dict[str, Any]:
        return {
            "room_code": self.room_code,
            "host_name": self.host_name,
            "ended": self.ended,
            "created_at": self.created_at,
            "settings": self.settings.to_public_dict(include_passcode=for_host),
            "peers": [p.to_public_dict() for p in self.peers.values()],
            "waiting": list(self.waiting.values()) if for_host else [],
            "chat_messages": self.chat_messages[-100:],
            "poll": self.public_poll(),
            "breakout_rooms": self.breakout_rooms,
            "breakouts_open": self.breakouts_open,
            "breakout_ends_at": self.breakout_ends_at,
            "recording": self.recording,
            "requests": self.requests if for_host else [],
            "action_log": self.action_log[:50] if for_host else [],
            "attendance": self.attendance if for_host else [],
            "solo_deadline": self.solo_deadline,
        }


class SessionManager:
    """Central singleton manager for all active meeting room sessions."""

    def __init__(self) -> None:
        self._rooms: dict[str, RoomSession] = {}

    def get_or_create_room(self, room_code: str, host_name: str = "") -> RoomSession:
        clean_code = room_code.strip().upper()
        if clean_code not in self._rooms:
            self._rooms[clean_code] = RoomSession(room_code=clean_code, host_name=host_name)
            logger.info("Created in-memory session for room '%s'", clean_code)
        elif host_name and not self._rooms[clean_code].host_name:
            self._rooms[clean_code].host_name = host_name
        return self._rooms[clean_code]

    def create_room(self, room_code: str, host_name: str = "") -> RoomSession:
        return self.get_or_create_room(room_code, host_name=host_name)

    def get_room(self, room_code: str) -> RoomSession | None:
        return self._rooms.get(room_code.strip().upper())

    def register_peer(
        self,
        room_code: str,
        peer_id: str,
        username: str,
        language: str = "en",
        signaling_ws: WebSocket | None = None,
        caption_ws: WebSocket | None = None,
        role: str | None = None,
    ) -> ConnectedPeer:
        room = self.get_or_create_room(room_code)
        peer = room.peers.get(peer_id)
        if not peer:
            # Determine role: preserve explicit role, or match host_name if first host
            assigned_role = role or "member"
            if assigned_role == "member" and room.host_name and username == room.host_name:
                has_host = any(p.role == "host" for p in room.peers.values())
                if not has_host:
                    assigned_role = "host"
            bg = AVATAR_GRADIENTS[len(room.peers) % len(AVATAR_GRADIENTS)]
            initial_mic = not room.settings.mute_on_enter if assigned_role == "member" else True
            peer = ConnectedPeer(
                peer_id=peer_id,
                username=username,
                target_language=language,
                role=assigned_role,
                mic=initial_mic,
                bg=bg,
                signaling_ws=signaling_ws,
                caption_ws=caption_ws,
            )
            room.peers[peer_id] = peer
            room.record_join_attendance(peer_id, username, assigned_role)
            logger.info(
                "Registered peer %s (%s, role=%s) in room %s",
                username,
                peer_id,
                assigned_role,
                room_code,
            )
        else:
            if signaling_ws:
                peer.signaling_ws = signaling_ws
            if caption_ws:
                peer.caption_ws = caption_ws
            if role:
                peer.role = role
            peer.target_language = language
            peer.username = username
        return peer

    def update_language(self, room_code: str, peer_id: str, language: str) -> bool:
        room = self.get_room(room_code)
        if room and peer_id in room.peers:
            room.peers[peer_id].target_language = language
            logger.info(
                "Updated language to %s for peer %s in room %s", language, peer_id, room_code
            )
            return True
        return False

    def remove_peer(self, room_code: str, peer_id: str) -> ConnectedPeer | None:
        room = self.get_room(room_code)
        if not room:
            return None
        peer = room.peers.pop(peer_id, None)
        if peer:
            room.record_leave_attendance(peer_id)
            logger.info("Removed peer %s (%s) from room %s", peer.username, peer_id, room_code)
        return peer

    async def broadcast_signaling(
        self,
        room_code: str,
        message: dict[str, Any],
        exclude_peer_id: str | None = None,
    ) -> None:
        """Broadcast a signaling/sync message to all peers in the room."""
        room = self.get_room(room_code)
        if not room:
            return

        for peer_id, peer in list(room.peers.items()):
            if exclude_peer_id and peer_id == exclude_peer_id:
                continue
            if peer.signaling_ws:
                try:
                    await peer.signaling_ws.send_json(message)
                except Exception as exc:
                    logger.debug("Failed sending signaling to peer %s: %s", peer_id, exc)

    async def broadcast_hosts(self, room_code: str, message: dict[str, Any]) -> None:
        """Send a notification only to host and co-host peers."""
        room = self.get_room(room_code)
        if not room:
            return
        for peer in list(room.peers.values()):
            if peer.role in ("host", "cohost") and peer.signaling_ws:
                try:
                    await peer.signaling_ws.send_json(message)
                except Exception as exc:
                    logger.debug("Failed sending host msg to %s: %s", peer.peer_id, exc)

    async def send_signaling_to(
        self,
        room_code: str,
        target_peer_id: str,
        message: dict[str, Any],
    ) -> bool:
        """Send a direct signaling frame to a specific peer."""
        room = self.get_room(room_code)
        if not room:
            return False
        peer = room.get_peer(target_peer_id)
        if peer and peer.signaling_ws:
            try:
                await peer.signaling_ws.send_json(message)
                return True
            except Exception as exc:
                logger.debug("Failed direct signaling to peer %s: %s", target_peer_id, exc)
        return False

    async def broadcast_caption(
        self,
        room_code: str,
        speaker_name: str,
        original_text: str,
        source_lang: str,
        translations: dict[str, str],
        timings: dict[str, float],
        tts_audio: dict[str, str] | None = None,
    ) -> None:
        """Deliver translated captions and synthesized speech to each listener in their requested language."""
        room = self.get_room(room_code)
        if not room:
            return

        for peer_id, peer in list(room.peers.items()):
            target_lang = peer.target_language or "en"
            if target_lang == source_lang:
                translated = original_text
            else:
                translated = translations.get(target_lang, original_text)

            tts_b64 = (tts_audio or {}).get(target_lang, "")

            payload = {
                "type": "caption",
                "speaker_name": speaker_name,
                "original_text": original_text,
                "source_lang": source_lang,
                "translated_text": translated,
                "target_lang": target_lang,
                "tts_audio": tts_b64,
                "timings": timings,
            }

            target_socket = peer.caption_ws or peer.signaling_ws
            if target_socket:
                try:
                    await target_socket.send_json(payload)
                except Exception as exc:
                    logger.debug("Failed sending caption to peer %s: %s", peer_id, exc)

    async def broadcast_tts_audio(
        self,
        room_code: str,
        speaker_name: str,
        tts_audio: dict[str, str],
    ) -> None:
        """Deliver synthesized TTS audio asynchronously after captions are already shown."""
        room = self.get_room(room_code)
        if not room or not tts_audio:
            return

        for peer_id, peer in list(room.peers.items()):
            target_lang = peer.target_language or "en"
            gender = peer.voice_gender or "female"
            tts_b64 = tts_audio.get(f"{target_lang}:{gender}") or tts_audio.get(target_lang, "")
            if not tts_b64:
                continue

            target_socket = peer.caption_ws or peer.signaling_ws
            if target_socket:
                try:
                    await target_socket.send_json(
                        {
                            "type": "caption",
                            "audio_only": True,
                            "speaker_name": speaker_name,
                            "target_lang": target_lang,
                            "tts_audio": tts_b64,
                        }
                    )
                except Exception as exc:
                    logger.debug("Failed sending TTS audio to peer %s: %s", peer_id, exc)


# Global singleton session manager
session_manager = SessionManager()
