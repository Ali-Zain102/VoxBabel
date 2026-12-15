// VoxBabel — WebRTC Mesh Peer Connection & Live Sync Hook
// Manages RTCPeerConnection mesh, screen sharing, speaking detection, and room sync.

import { useEffect, useRef, useState, useCallback } from 'react';
import { getIceServers } from '../api/rest';
import { createSignalingSocket } from '../api/ws-client';
import { sendAnswer, sendIceCandidate, sendOffer } from './signaling';

const VIDEO_CONSTRAINTS = {
  facingMode: 'user',
  width: { ideal: 640, max: 1280 },
  height: { ideal: 480, max: 720 },
  frameRate: { ideal: 24, max: 30 },
};

const turnUrl = (import.meta.env.VITE_TURN_URL || '').trim();
const turnUser = (import.meta.env.VITE_TURN_USERNAME || '').trim();
const turnCred = (import.meta.env.VITE_TURN_CREDENTIAL || '').trim();

const ICE_SERVERS = {
  iceCandidatePoolSize: 4,
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    ...(turnUrl
      ? [
          {
            urls: turnUrl.includes('global.relay.metered.ca')
              ? [
                  'turn:global.relay.metered.ca:80',
                  'turn:global.relay.metered.ca:80?transport=tcp',
                  'turn:global.relay.metered.ca:443',
                  turnUrl,
                ]
              : turnUrl,
            username: turnUser,
            credential: turnCred,
          },
        ]
      : []),
  ],
};

const candType = (c) => (c?.candidate?.match(/ typ (\w+)/)?.[1] || 'unknown');
const candProto = (c) => (c?.candidate?.split(' ')[2] || 'unknown').toLowerCase();

export function usePeerConnection({
  roomCode,
  peerId,
  username,
  language,
  voiceGender = 'female',
  hostToken = null,
  initialMic = true,
  initialCam = false,
  onCaptionReceived,
  onSyncEvent,
}) {
  const [localStream, setLocalStream] = useState(null);
  const [screenStream, setScreenStream] = useState(null);
  const [remotePeers, setRemotePeers] = useState({}); // peerId -> { stream, username }
  const [remoteScreens, setRemoteScreens] = useState({}); // peerId -> { stream, username }
  const [isAudioMuted, setIsAudioMuted] = useState(!initialMic);
  const [isVideoMuted, setIsVideoMuted] = useState(!initialCam);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [mediaError, setMediaError] = useState(null);
  const [connectionStatus, setConnectionStatus] = useState('connecting');
  const [iceStatus, setIceStatus] = useState('idle'); // idle | checking | connected | failed
  const [networkQuality, setNetworkQuality] = useState('good'); // good | fair | poor

  const signalingRef = useRef(null);
  const localStreamRef = useRef(null);
  const screenStreamRef = useRef(null);
  const screenSendersRef = useRef(new Map()); // peerId -> RTCRtpSender
  const remoteScreenIdsRef = useRef(new Map()); // peerId -> screen_stream_id
  const incomingStreamsRef = useRef(new Map()); // streamId -> { peerId, stream, username }
  const pendingIceRef = useRef(new Map()); // peerId -> RTCIceCandidateInit[]
  const peerConnectionsRef = useRef(new Map()); // peerId -> RTCPeerConnection
  const iceConfigRef = useRef(ICE_SERVERS);
  const onCaptionRef = useRef(onCaptionReceived);
  const onSyncRef = useRef(onSyncEvent);
  const initialMicRef = useRef(initialMic);
  const initialCamRef = useRef(initialCam);
  const initialLangRef = useRef(language);
  const initialVoiceGenderRef = useRef(voiceGender);

  useEffect(() => {
    onCaptionRef.current = onCaptionReceived;
  }, [onCaptionReceived]);

  useEffect(() => {
    onSyncRef.current = onSyncEvent;
  }, [onSyncEvent]);

  const renegotiatePeer = useCallback(async (targetPeerId, pc) => {
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendOffer(signalingRef.current, targetPeerId, offer);
    } catch (err) {
      console.error('Renegotiation failed:', err);
    }
  }, []);

  const createPeerConnection = useCallback((targetPeerId, targetUsername) => {
    if (peerConnectionsRef.current.has(targetPeerId)) {
      return peerConnectionsRef.current.get(targetPeerId);
    }

    const pc = new RTCPeerConnection(iceConfigRef.current);
    peerConnectionsRef.current.set(targetPeerId, pc);

    const localTracks = localStreamRef.current?.getTracks() || [];
    localTracks.forEach((track) => {
      pc.addTrack(track, localStreamRef.current);
    });
    // Reserve sendrecv channels for missing kinds so turning mic/camera on
    // mid-call is a replaceTrack, not a renegotiation (which silently failed
    // for phone camera -> PC: local preview worked, peers never got video).
    if (!localTracks.some((track) => track.kind === 'audio')) {
      pc.addTransceiver('audio', { direction: 'sendrecv' });
    }
    if (!localTracks.some((track) => track.kind === 'video')) {
      pc.addTransceiver('video', { direction: 'sendrecv' });
    }

    if (screenStreamRef.current) {
      const sTrack = screenStreamRef.current.getVideoTracks()[0];
      if (sTrack) {
        const sender = pc.addTrack(sTrack, screenStreamRef.current);
        screenSendersRef.current.set(targetPeerId, sender);
      }
    }

    pc.ontrack = (event) => {
      console.log('[ICE] track', targetUsername || targetPeerId, event.track.kind, 'muted=' + event.track.muted);
      event.track.onmute = () => console.log('[ICE] track muted', event.track.kind);
      event.track.onunmute = () => console.log('[ICE] track unmuted', event.track.kind);
      event.track.onended = () => console.log('[ICE] track ended', event.track.kind);
      const [incomingStream] = event.streams;
      if (!incomingStream) return;

      incomingStreamsRef.current.set(incomingStream.id, {
        peerId: targetPeerId,
        stream: incomingStream,
        username: targetUsername || 'Participant',
      });

      const expectedScreenId = remoteScreenIdsRef.current.get(targetPeerId);
      if (expectedScreenId && incomingStream.id === expectedScreenId && event.track.kind === 'video') {
        setRemoteScreens((prevScr) => ({
          ...prevScr,
          [targetPeerId]: {
            stream: incomingStream,
            username: targetUsername || 'Participant',
          },
        }));
        incomingStream.onremovetrack = () => {
          setRemoteScreens((prevScr) => {
            const next = { ...prevScr };
            delete next[targetPeerId];
            return next;
          });
        };
        return;
      }

      setRemotePeers((prev) => {
        const existing = prev[targetPeerId];
        // Merge tracks into a fresh MediaStream reference so React re-renders video/audio elements
        const merged = existing?.stream
          ? new MediaStream([...existing.stream.getTracks().filter((t) => t.id !== event.track.id), event.track])
          : new MediaStream(incomingStream.getTracks());
        return {
          ...prev,
          [targetPeerId]: {
            stream: merged,
            username: targetUsername || existing?.username || 'Participant',
          },
        };
      });
    };

    pc.onicecandidate = (event) => {
      if (!event.candidate) {
        console.log('[ICE] local gathering complete', targetUsername || targetPeerId);
        return;
      }
      console.log('[ICE] local candidate', candType(event.candidate), candProto(event.candidate));
      if (signalingRef.current) {
        sendIceCandidate(signalingRef.current, targetPeerId, event.candidate);
      }
    };

    pc.onicecandidateerror = (event) => {
      if (event.errorCode) {
        console.warn('[ICE] candidate error', event.errorCode, event.url);
        if (event.errorCode === 401 || event.errorCode === 403) {
          setMediaError(`TURN auth failed (${event.errorCode}): check backend TURN settings.`);
        }
      }
    };

    pc.oniceconnectionstatechange = () => {
      const st = pc.iceConnectionState;
      console.log('[ICE] iceState', targetUsername || targetPeerId, st);
      setRemotePeers((prev) =>
        prev[targetPeerId]
          ? { ...prev, [targetPeerId]: { ...prev[targetPeerId], iceState: st } }
          : prev,
      );
      if (st === 'connected' || st === 'completed') {
        setIceStatus('connected');
        setMediaError(null);
      } else if (st === 'checking' || st === 'new') {
        setIceStatus('checking');
      } else if (st === 'disconnected') {
        setIceStatus('checking');
      } else if (st === 'failed') {
        setIceStatus('failed');
      }
    };

    pc.onconnectionstatechange = () => {
      console.log('[ICE] connectionState', targetUsername || targetPeerId, pc.connectionState);
      if (pc.connectionState === 'failed' && (pc._iceRestarts || 0) < 2) {
        pc._iceRestarts = (pc._iceRestarts || 0) + 1;
        console.log('[ICE] restarting ICE attempt', pc._iceRestarts);
        try {
          pc.restartIce();
          renegotiatePeer(targetPeerId, pc);
        } catch (err) {
          console.warn('[ICE] restartIce failed', err?.message);
        }
        return;
      }
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        pc.close();
        peerConnectionsRef.current.delete(targetPeerId);
        screenSendersRef.current.delete(targetPeerId);
        pendingIceRef.current.delete(targetPeerId);
        setRemotePeers((prev) => {
          const next = { ...prev };
          delete next[targetPeerId];
          return next;
        });
        setRemoteScreens((prev) => {
          const next = { ...prev };
          delete next[targetPeerId];
          return next;
        });
      }
    };

    return pc;
  }, [renegotiatePeer]);

  useEffect(() => {
    let isMounted = true;
    let audioCtx = null;
    let vadInterval = null;
    let statsInterval = null;
    const pcs = peerConnectionsRef.current;

    async function initMediaAndSignaling() {
      try {
        const iceData = await getIceServers(roomCode);
        if (iceData?.iceServers?.length) {
          iceConfigRef.current = { iceCandidatePoolSize: 4, iceServers: iceData.iceServers };
          const hasTurn = iceData.iceServers.some((s) => JSON.stringify(s.urls).includes('turn'));
          console.log('[ICE] config source=backend servers=' + iceData.iceServers.length + ' hasTurn=' + hasTurn);
        } else {
          console.warn('[ICE] config source=fallback (empty backend response)');
        }
      } catch (err) {
        console.warn('[ICE] config source=fallback fetch failed:', err?.message || err);
      }

      let stream = null;
      const audioConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      };
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: VIDEO_CONSTRAINTS,
          audio: audioConstraints,
        });
        setMediaError(null);
      } catch (mediaErr) {
        console.warn('Video+audio unavailable, trying audio-only:', mediaErr);
        if (mediaErr?.name === 'NotAllowedError') {
          setMediaError('Camera or microphone permission was denied.');
        }
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: false,
            audio: audioConstraints,
          });
        } catch (audioErr) {
          console.warn('Could not acquire camera/mic, continuing in view mode:', audioErr);
          setMediaError('Camera and microphone unavailable. Joined in view-only mode.');
          setConnectionStatus('media_restricted');
        }
      }

      if (!isMounted) {
        stream?.getTracks().forEach((t) => t.stop());
        return;
      }

      if (stream) {
        const audioTrack = stream.getAudioTracks()[0];
        const videoTrack = stream.getVideoTracks()[0];
        if (audioTrack) {
          audioTrack.enabled = initialMicRef.current;
          setIsAudioMuted(!initialMicRef.current);
        } else {
          setIsAudioMuted(true);
        }
        if (videoTrack) {
          videoTrack.enabled = initialCamRef.current;
          setIsVideoMuted(!initialCamRef.current);
        } else {
          setIsVideoMuted(true);
        }
        localStreamRef.current = stream;
        setLocalStream(stream);

        // Real speaker detection via Web Audio AnalyserNode
        if (audioTrack) {
          try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            audioCtx = new AudioCtx();
            const src = audioCtx.createMediaStreamSource(stream);
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 256;
            src.connect(analyser);
            const buf = new Uint8Array(analyser.frequencyBinCount);
            let lastSpoke = false;
            vadInterval = setInterval(() => {
              if (!localStreamRef.current) return;
              const tr = localStreamRef.current.getAudioTracks()[0];
              if (!tr || !tr.enabled) {
                if (lastSpoke) {
                  lastSpoke = false;
                  setIsSpeaking(false);
                  signalingRef.current?.send({ type: 'state_update', speaking: false });
                }
                return;
              }
              analyser.getByteFrequencyData(buf);
              const avg = buf.reduce((a, b) => a + b, 0) / buf.length;
              const nowSpeaking = avg > 18;
              if (nowSpeaking !== lastSpoke) {
                lastSpoke = nowSpeaking;
                setIsSpeaking(nowSpeaking);
                signalingRef.current?.send({ type: 'state_update', speaking: nowSpeaking });
              }
            }, 180);
          } catch {
            // AudioContext not available
          }
        }
      }

      const signaling = createSignalingSocket({
        roomCode,
        peerId,
        username,
        language: initialLangRef.current,
        voiceGender: initialVoiceGenderRef.current,
        hostToken,
        onStatusChange: (status) => {
          if (isMounted) setConnectionStatus(status);
        },
        onMessage: async (msg) => {
          if (!isMounted) return;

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
              await renegotiatePeer(peer.peer_id, pc);
            }
            // Push initial mic/cam state
            signalingRef.current?.send({
              type: 'state_update',
              mic: initialMicRef.current && !!localStreamRef.current?.getAudioTracks()[0],
              cam: initialCamRef.current && !!localStreamRef.current?.getVideoTracks()[0],
            });
          } else if (msg.type === 'peer_joined') {
            setRemotePeers((prev) => ({
              ...prev,
              [msg.peer_id]: {
                stream: prev[msg.peer_id]?.stream || null,
                username: msg.username || prev[msg.peer_id]?.username || 'Participant',
              },
            }));
            createPeerConnection(msg.peer_id, msg.username);
            onSyncRef.current?.(msg);
          } else if (msg.type === 'offer') {
            const pc = createPeerConnection(msg.from_peer_id);
            try {
              if (pc.signalingState !== 'stable') {
                await pc.setLocalDescription({ type: 'rollback' });
              }
              await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
              const queued = pendingIceRef.current.get(msg.from_peer_id) || [];
              pendingIceRef.current.delete(msg.from_peer_id);
              for (const cand of queued) {
                await pc.addIceCandidate(new RTCIceCandidate(cand)).catch((e) => console.warn('[ICE] queued candidate add failed', candType(cand), e?.message));
              }
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              sendAnswer(signalingRef.current, msg.from_peer_id, answer);
            } catch (err) {
              console.error('Failed handling offer:', err);
            }
          } else if (msg.type === 'answer') {
            const pc = pcs.get(msg.from_peer_id);
            if (pc) {
              try {
                await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
                const queued = pendingIceRef.current.get(msg.from_peer_id) || [];
                pendingIceRef.current.delete(msg.from_peer_id);
                for (const cand of queued) {
                  await pc.addIceCandidate(new RTCIceCandidate(cand)).catch((e) => console.warn('[ICE] queued candidate add failed', candType(cand), e?.message));
                }
              } catch (err) {
                console.error('Failed setting remote description:', err);
              }
            }
          } else if (msg.type === 'ice_candidate') {
            const pc = pcs.get(msg.from_peer_id);
            if (pc && msg.payload) {
              console.log('[ICE] remote candidate', candType(msg.payload), candProto(msg.payload), pc.remoteDescription ? 'added' : 'queued');
              if (!pc.remoteDescription) {
                const list = pendingIceRef.current.get(msg.from_peer_id) || [];
                list.push(msg.payload);
                pendingIceRef.current.set(msg.from_peer_id, list);
              } else {
                try {
                  await pc.addIceCandidate(new RTCIceCandidate(msg.payload));
                } catch (err) {
                  console.error('Failed adding ICE candidate:', err);
                }
              }
            }
          } else if (msg.type === 'peer_left') {
            const pc = pcs.get(msg.peer_id);
            if (pc) {
              pc.close();
              pcs.delete(msg.peer_id);
            }
            screenSendersRef.current.delete(msg.peer_id);
            setRemotePeers((prev) => {
              const next = { ...prev };
              delete next[msg.peer_id];
              return next;
            });
            setRemoteScreens((prev) => {
              const next = { ...prev };
              delete next[msg.peer_id];
              return next;
            });
            onSyncRef.current?.(msg);
          } else if (msg.type === 'caption') {
            onCaptionRef.current?.(msg);
          } else {
            // Forward all live sync messages (room_state, peer_updated, chat_message, poll_update, etc.)
            if (msg.type === 'room_state' && msg.state?.peers) {
              msg.state.peers.forEach((p) => {
                if (p.share && p.screen_stream_id) {
                  remoteScreenIdsRef.current.set(p.peer_id, p.screen_stream_id);
                } else {
                  remoteScreenIdsRef.current.delete(p.peer_id);
                }
              });
            }
            if (msg.type === 'peer_updated' && msg.peer) {
              if (msg.peer.share && msg.peer.screen_stream_id) {
                remoteScreenIdsRef.current.set(msg.peer_id, msg.peer.screen_stream_id);
                const cached = incomingStreamsRef.current.get(msg.peer.screen_stream_id);
                if (cached) {
                  setRemoteScreens((prevScr) => ({
                    ...prevScr,
                    [msg.peer_id]: {
                      stream: cached.stream,
                      username: msg.peer.username || cached.username || 'Participant',
                    },
                  }));
                }
              } else {
                remoteScreenIdsRef.current.delete(msg.peer_id);
                setRemoteScreens((prev) => {
                  if (!prev[msg.peer_id]) return prev;
                  const next = { ...prev };
                  delete next[msg.peer_id];
                  return next;
                });
              }
            }
            // Enforce server-triggered mute/stop_video on local tracks!
            if (msg.type === 'peer_updated' && msg.peer_id === peerId && msg.peer) {
              if (!msg.peer.mic && localStreamRef.current) {
                const at = localStreamRef.current.getAudioTracks()[0];
                if (at && at.enabled) {
                  at.enabled = false;
                  setIsAudioMuted(true);
                }
              }
              if (!msg.peer.cam && localStreamRef.current) {
                const vt = localStreamRef.current.getVideoTracks()[0];
                if (vt && vt.enabled) {
                  vt.enabled = false;
                  setIsVideoMuted(true);
                }
              }
            }
            onSyncRef.current?.(msg);
          }
        },
        onError: () => setConnectionStatus('error'),
        onClose: () => setConnectionStatus('disconnected'),
      });

      signalingRef.current = signaling;
      // Announce real mic/cam state so other tiles do not show stale muted icons
      setTimeout(() => {
        signalingRef.current?.send({
          type: 'state_update',
          mic: initialMicRef.current,
          cam: initialCamRef.current,
        });
      }, 800);

      // Monitor WebRTC RTT for network quality indicator
      statsInterval = setInterval(async () => {
        const firstPc = pcs.values().next().value;
        if (!firstPc) return;
        try {
          const stats = await firstPc.getStats();
          const byId = {};
          stats.forEach((r) => { byId[r.id] = r; });
          stats.forEach((report) => {
            if (report.type === 'candidate-pair' && (report.nominated || report.selected)) {
              console.log('[ICE] selected pair', byId[report.localCandidateId]?.candidateType, '->', byId[report.remoteCandidateId]?.candidateType, 'bytesReceived=' + report.bytesReceived);
            }
            if (report.type === 'inbound-rtp') {
              console.log('[ICE] inbound', report.kind, 'bytesReceived=' + report.bytesReceived);
            }
            if (report.type === 'candidate-pair' && report.state === 'succeeded' && typeof report.currentRoundTripTime === 'number') {
              const rttMs = report.currentRoundTripTime * 1000;
              setNetworkQuality(rttMs < 150 ? 'good' : rttMs < 350 ? 'fair' : 'poor');
            }
          });
        } catch {
          // Ignore stats error
        }
      }, 5000);
    }

    initMediaAndSignaling();

    return () => {
      isMounted = false;
      if (vadInterval) clearInterval(vadInterval);
      if (statsInterval) clearInterval(statsInterval);
      if (audioCtx) audioCtx.close().catch(() => {});
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => track.stop());
      }
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((track) => track.stop());
      }
      pcs.forEach((pc) => pc.close());
      pcs.clear();
      signalingRef.current?.close();
    };
  }, [roomCode, peerId, username, hostToken, createPeerConnection, renegotiatePeer]);

  const toggleAudio = useCallback(async () => {
    if (localStreamRef.current) {
      const audioTrack = localStreamRef.current.getAudioTracks()[0];
      if (audioTrack && audioTrack.readyState === 'live') {
        const nextEnabled = !audioTrack.enabled;
        audioTrack.enabled = nextEnabled;
        setIsAudioMuted(!nextEnabled);
        signalingRef.current?.send({ type: 'state_update', mic: nextEnabled });
        return nextEnabled;
      }
      if (audioTrack) {
        localStreamRef.current.removeTrack(audioTrack);
        audioTrack.stop();
      }
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setMediaError('Microphone requires HTTPS on other devices (use your HTTPS tunnel link).');
      return false;
    }
    // Lazily acquire microphone if it wasn't captured initially or ended
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const newTrack = s.getAudioTracks()[0];
      if (newTrack) {
        if (!localStreamRef.current) {
          localStreamRef.current = s;
          setLocalStream(s);
        } else {
          localStreamRef.current.addTrack(newTrack);
        }
        for (const [targetPeerId, pc] of peerConnectionsRef.current.entries()) {
          const audioTransceiver = pc
            .getTransceivers()
            .find((tr) => tr.receiver.track?.kind === 'audio');
          if (audioTransceiver) {
            await audioTransceiver.sender.replaceTrack(newTrack);
          } else {
            pc.addTrack(newTrack, localStreamRef.current);
            await renegotiatePeer(targetPeerId, pc);
          }
        }
        setIsAudioMuted(false);
        signalingRef.current?.send({ type: 'state_update', mic: true });
        return true;
      }
    } catch (err) {
      setMediaError(err?.message || 'Microphone permission denied.');
    }
    return false;
  }, [renegotiatePeer]);

  const toggleVideo = useCallback(async () => {
    if (localStreamRef.current) {
      const videoTrack = localStreamRef.current.getVideoTracks()[0];
      if (videoTrack && videoTrack.readyState === 'live') {
        const nextEnabled = !videoTrack.enabled;
        videoTrack.enabled = nextEnabled;
        setIsVideoMuted(!nextEnabled);
        signalingRef.current?.send({ type: 'state_update', cam: nextEnabled });
        return nextEnabled;
      }
      if (videoTrack) {
        localStreamRef.current.removeTrack(videoTrack);
        videoTrack.stop();
      }
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setMediaError('Camera requires HTTPS on other devices (use your HTTPS tunnel link).');
      return false;
    }
    // Lazily acquire camera if it wasn't captured initially or ended
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: VIDEO_CONSTRAINTS });
      const newTrack = s.getVideoTracks()[0];
      if (newTrack) {
        if (!localStreamRef.current) {
          localStreamRef.current = s;
          setLocalStream(s);
        } else {
          localStreamRef.current.addTrack(newTrack);
          setLocalStream(new MediaStream(localStreamRef.current.getTracks()));
        }
        for (const [targetPeerId, pc] of peerConnectionsRef.current.entries()) {
          const videoTransceiver = pc
            .getTransceivers()
            .find(
              (tr) =>
                tr.receiver.track?.kind === 'video' &&
                tr.sender !== screenSendersRef.current.get(targetPeerId),
            );
          if (videoTransceiver) {
            await videoTransceiver.sender.replaceTrack(newTrack);
          } else {
            pc.addTrack(newTrack, localStreamRef.current);
            await renegotiatePeer(targetPeerId, pc);
          }
        }
        setIsVideoMuted(false);
        signalingRef.current?.send({ type: 'state_update', cam: true });
        return true;
      }
    } catch (err) {
      setMediaError(err?.message || 'Camera permission denied.');
    }
    return false;
  }, [renegotiatePeer]);

  const stopScreenShare = useCallback(async () => {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      setScreenStream(null);
    }
    for (const [targetPeerId, sender] of screenSendersRef.current.entries()) {
      const pc = peerConnectionsRef.current.get(targetPeerId);
      if (pc && sender) {
        try {
          pc.removeTrack(sender);
          await renegotiatePeer(targetPeerId, pc);
        } catch {
          // Ignore removeTrack error
        }
      }
    }
    screenSendersRef.current.clear();
    signalingRef.current?.send({ type: 'state_update', share: false });
  }, [renegotiatePeer]);

  const startScreenShare = useCallback(
    async ({ shareAudio = false } = {}) => {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        setMediaError('Screen sharing is not supported on mobile browsers.');
        return false;
      }
      try {
        const scr = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: shareAudio,
        });
        screenStreamRef.current = scr;
        setScreenStream(scr);
        // Announce screen_stream_id BEFORE renegotiation so peers classify the incoming track immediately
        signalingRef.current?.send({
          type: 'state_update',
          share: true,
          screen_stream_id: scr.id,
        });
        const sTrack = scr.getVideoTracks()[0];
        if (sTrack) {
          sTrack.onended = () => {
            stopScreenShare();
          };
          for (const [targetPeerId, pc] of peerConnectionsRef.current.entries()) {
            const sender = pc.addTrack(sTrack, scr);
            screenSendersRef.current.set(targetPeerId, sender);
            await renegotiatePeer(targetPeerId, pc);
          }
        }
        return true;
      } catch (err) {
        if (err?.name !== 'AbortError' && err?.name !== 'NotAllowedError') {
          setMediaError(err?.message || 'Screen sharing failed on this device.');
        }
        console.warn('Screen share cancelled or failed:', err);
        return false;
      }
    },
    [renegotiatePeer, stopScreenShare],
  );

  const updateAudioConstraints = useCallback(async ({ noiseSuppression, echoCancellation, deviceId }) => {
    const at = localStreamRef.current?.getAudioTracks()[0];
    if (!at) return;
    try {
      if (deviceId) {
        const newStream = await navigator.mediaDevices.getUserMedia({
          audio: { deviceId: { exact: deviceId }, noiseSuppression, echoCancellation, autoGainControl: true },
        });
        const newTrack = newStream.getAudioTracks()[0];
        if (newTrack) {
          newTrack.enabled = at.enabled;
          localStreamRef.current.removeTrack(at);
          at.stop();
          localStreamRef.current.addTrack(newTrack);
          peerConnectionsRef.current.forEach((pc) => {
            const sender = pc.getSenders().find((s) => s.track?.kind === 'audio');
            if (sender) sender.replaceTrack(newTrack);
          });
        }
      } else {
        await at.applyConstraints({ noiseSuppression, echoCancellation });
      }
    } catch (err) {
      console.warn('Audio constraint update failed:', err);
    }
  }, []);

  const sendSync = useCallback((payload) => {
    signalingRef.current?.send(payload);
  }, []);

  return {
    localStream,
    screenStream,
    remotePeers,
    remoteScreens,
    isAudioMuted,
    isVideoMuted,
    isSpeaking,
    mediaError,
    connectionStatus,
    iceStatus,
    networkQuality,
    toggleAudio,
    toggleVideo,
    startScreenShare,
    stopScreenShare,
    updateAudioConstraints,
    sendSync,
    signalingClient: signalingRef.current,
  };
}
