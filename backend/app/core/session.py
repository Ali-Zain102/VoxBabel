# VoxBabel Backend — Meeting Session Manager
"""
In-memory management of active meeting rooms, connected WebRTC peers,
WebSocket connections, and participant target languages.
"""

import logging
from dataclasses import dataclass, field
from typing import Any

from fastapi import WebSocket

logger = logging.getLogger(__name__)


@dataclass
class ConnectedPeer:
    """Represents an active client connected to a room session."""

    peer_id: str
    username: str
    target_language: str
    signaling_ws: WebSocket | None = None
    caption_ws: WebSocket | None = None
    audio_ws: WebSocket | None = None


@dataclass
class RoomSession:
    """Represents an in-memory active meeting room."""

    room_code: str
    peers: dict[str, ConnectedPeer] = field(default_factory=dict)

    @property
    def target_languages(self) -> set[str]:
        """All unique target languages requested by listeners in this room."""
        return {p.target_language for p in self.peers.values() if p.target_language}

    def get_peer(self, peer_id: str) -> ConnectedPeer | None:
        return self.peers.get(peer_id)


class SessionManager:
    """Central singleton manager for all active meeting room sessions."""

    def __init__(self) -> None:
        self._rooms: dict[str, RoomSession] = {}

    def get_or_create_room(self, room_code: str) -> RoomSession:
        clean_code = room_code.strip().upper()
        if clean_code not in self._rooms:
            self._rooms[clean_code] = RoomSession(room_code=clean_code)
            logger.info("Created in-memory session for room '%s'", clean_code)
        return self._rooms[clean_code]

    def create_room(self, room_code: str) -> RoomSession:
        return self.get_or_create_room(room_code)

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
    ) -> ConnectedPeer:
        room = self.get_or_create_room(room_code)
        peer = room.peers.get(peer_id)
        if not peer:
            peer = ConnectedPeer(
                peer_id=peer_id,
                username=username,
                target_language=language,
                signaling_ws=signaling_ws,
                caption_ws=caption_ws,
            )
            room.peers[peer_id] = peer
            logger.info("Registered peer %s (%s) in room %s", username, peer_id, room_code)
        else:
            if signaling_ws:
                peer.signaling_ws = signaling_ws
            if caption_ws:
                peer.caption_ws = caption_ws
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
            logger.info("Removed peer %s (%s) from room %s", peer.username, peer_id, room_code)
        if not room.peers:
            # Clean up empty room session to prevent memory leak
            self._rooms.pop(room.room_code, None)
            logger.info("Cleaned up empty room session %s", room_code)
        return peer

    async def broadcast_signaling(
        self,
        room_code: str,
        message: dict[str, Any],
        exclude_peer_id: str | None = None,
    ) -> None:
        """Broadcast a signaling message to all peers in the room."""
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
        """Deliver translated captions and synthesized speech to each listener in their specific requested language."""
        room = self.get_room(room_code)
        if not room:
            return

        for peer_id, peer in list(room.peers.items()):
            target_lang = peer.target_language or "en"
            # If target language equals source language, deliver original text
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

            # Send over caption WebSocket or signaling WebSocket fallback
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
            tts_b64 = tts_audio.get(target_lang, "")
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
