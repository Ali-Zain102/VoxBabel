// VoxBabel — WebRTC Mesh Peer Connection Hook
// Uses useRef for mutable RTCPeerConnection instances to avoid React re-render loops.

import { useEffect, useRef, useState, useCallback } from 'react';
import { createSignalingSocket } from '../api/ws-client';
import { sendAnswer, sendIceCandidate, sendOffer } from './signaling';

const ICE_SERVERS = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export function usePeerConnection({ roomCode, peerId, username, language, onCaptionReceived }) {
  const [localStream, setLocalStream] = useState(null);
  const [remotePeers, setRemotePeers] = useState({}); // peerId -> { stream, username }
  const [isAudioMuted, setIsAudioMuted] = useState(false);
  const [isVideoMuted, setIsVideoMuted] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState('connecting');

  const signalingRef = useRef(null);
  const localStreamRef = useRef(null);
  const peerConnectionsRef = useRef(new Map()); // peerId -> RTCPeerConnection
  const onCaptionRef = useRef(onCaptionReceived);

  useEffect(() => {
    onCaptionRef.current = onCaptionReceived;
  }, [onCaptionReceived]);

  // Helper to create a single RTCPeerConnection
  const createPeerConnection = useCallback((targetPeerId, targetUsername) => {
    if (peerConnectionsRef.current.has(targetPeerId)) {
      return peerConnectionsRef.current.get(targetPeerId);
    }

    const pc = new RTCPeerConnection(ICE_SERVERS);
    peerConnectionsRef.current.set(targetPeerId, pc);

    // Attach local camera / audio tracks
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        pc.addTrack(track, localStreamRef.current);
      });
    }

    // Handle remote track arrivals
    pc.ontrack = (event) => {
      const [remoteStream] = event.streams;
      if (remoteStream) {
        setRemotePeers((prev) => ({
          ...prev,
          [targetPeerId]: {
            stream: remoteStream,
            username: targetUsername || prev[targetPeerId]?.username || 'Participant',
          },
        }));
      }
    };

    // Forward local ICE candidates through signaling
    pc.onicecandidate = (event) => {
      if (event.candidate && signalingRef.current) {
        sendIceCandidate(signalingRef.current, targetPeerId, event.candidate);
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
        pc.close();
        peerConnectionsRef.current.delete(targetPeerId);
        setRemotePeers((prev) => {
          const next = { ...prev };
          delete next[targetPeerId];
          return next;
        });
      }
    };

    return pc;
  }, []);

  // Initialize media devices and signaling socket
  useEffect(() => {
    let isMounted = true;

    async function initMediaAndSignaling() {
      let stream = null;
      const audioConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      };
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: audioConstraints,
        });
      } catch (mediaErr) {
        console.warn('Video+audio unavailable, trying audio-only:', mediaErr);
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: false,
            audio: audioConstraints,
          });
        } catch (audioErr) {
          console.warn('Could not acquire camera/mic, continuing in view mode:', audioErr);
          setConnectionStatus('media_restricted');
        }
      }

      if (!isMounted) {
        stream?.getTracks().forEach((t) => t.stop());
        return;
      }

      if (stream) {
        localStreamRef.current = stream;
        setLocalStream(stream);
      }

      // Always connect to WebRTC signaling server (even in view-only mode)
      const signaling = createSignalingSocket({
          roomCode,
          peerId,
          username,
          language,
          onMessage: async (msg) => {
            if (!isMounted) return;

            // 1. Existing peers list received on room join
            if (msg.type === 'room_peers') {
              setConnectionStatus('connected');
              setRemotePeers((prev) => {
                const next = { ...prev };
                for (const peer of msg.peers) {
                  if (!next[peer.peer_id]) {
                    next[peer.peer_id] = { stream: null, username: peer.username || 'Participant' };
                  }
                }
                return next;
              });
              for (const peer of msg.peers) {
                const pc = createPeerConnection(peer.peer_id, peer.username);
                // We initiate the offer to existing peers
                try {
                  const offer = await pc.createOffer();
                  await pc.setLocalDescription(offer);
                  sendOffer(signalingRef.current, peer.peer_id, offer);
                } catch (err) {
                  console.error('Failed creating offer:', err);
                }
              }
            }

            // 2. A new peer joined the room
            else if (msg.type === 'peer_joined') {
              setRemotePeers((prev) => ({
                ...prev,
                [msg.peer_id]: {
                  stream: prev[msg.peer_id]?.stream || null,
                  username: msg.username || prev[msg.peer_id]?.username || 'Participant',
                },
              }));
              createPeerConnection(msg.peer_id, msg.username);
            }

            // 3. Received SDP Offer
            else if (msg.type === 'offer') {
              const pc = createPeerConnection(msg.from_peer_id);
              try {
                await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                sendAnswer(signalingRef.current, msg.from_peer_id, answer);
              } catch (err) {
                console.error('Failed handling offer:', err);
              }
            }

            // 4. Received SDP Answer
            else if (msg.type === 'answer') {
              const pc = peerConnectionsRef.current.get(msg.from_peer_id);
              if (pc) {
                try {
                  await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
                } catch (err) {
                  console.error('Failed setting remote description:', err);
                }
              }
            }

            // 5. Received ICE Candidate
            else if (msg.type === 'ice_candidate') {
              const pc = peerConnectionsRef.current.get(msg.from_peer_id);
              if (pc && msg.payload) {
                try {
                  await pc.addIceCandidate(new RTCIceCandidate(msg.payload));
                } catch (err) {
                  console.error('Failed adding ICE candidate:', err);
                }
              }
            }

            // 6. Peer Left
            else if (msg.type === 'peer_left') {
              const pc = peerConnectionsRef.current.get(msg.peer_id);
              if (pc) {
                pc.close();
                peerConnectionsRef.current.delete(msg.peer_id);
              }
              setRemotePeers((prev) => {
                const next = { ...prev };
                delete next[msg.peer_id];
                return next;
              });
            }

            // 7. Live translated caption delivered via signaling fallback
            else if (msg.type === 'caption') {
              onCaptionRef.current?.(msg);
            }
          },
          onError: () => setConnectionStatus('error'),
          onClose: () => setConnectionStatus('disconnected'),
        });

      signalingRef.current = signaling;
    }

    initMediaAndSignaling();

    return () => {
      isMounted = false;
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => track.stop());
      }
      peerConnectionsRef.current.forEach((pc) => pc.close());
      peerConnectionsRef.current.clear();
      signalingRef.current?.close();
    };
  }, [roomCode, peerId, username, language, createPeerConnection]);

  const toggleAudio = useCallback(() => {
    if (localStreamRef.current) {
      const audioTrack = localStreamRef.current.getAudioTracks()[0];
      if (audioTrack) {
        audioTrack.enabled = !audioTrack.enabled;
        setIsAudioMuted(!audioTrack.enabled);
      }
    }
  }, []);

  const toggleVideo = useCallback(() => {
    if (localStreamRef.current) {
      const videoTrack = localStreamRef.current.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.enabled = !videoTrack.enabled;
        setIsVideoMuted(!videoTrack.enabled);
      }
    }
  }, []);

  return {
    localStream,
    remotePeers,
    isAudioMuted,
    isVideoMuted,
    connectionStatus,
    toggleAudio,
    toggleVideo,
    signalingClient: signalingRef.current,
  };
}
