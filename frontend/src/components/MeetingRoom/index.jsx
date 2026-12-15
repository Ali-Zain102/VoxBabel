// VoxBabel — Orbit Spatial Meeting Room
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { exportTranscriptTxt, leaveMeeting } from '../../api/rest';
import { AudioStreamingClient } from '../../audio/capture';
import { globalTTSPlayer } from '../../audio/playback';
import { useMeetingStore } from '../../stores/meetingStore';
import { sendLanguageUpdate } from '../../webrtc/signaling';
import { usePeerConnection } from '../../webrtc/usePeerConnection';
import OrbiMascot from '../OrbiMascot/index.jsx';

// Testing lock: English + Urdu only.
const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'ur', label: 'Urdu' },
];

const REACTIONS = ['👏', '❤️', '😂', '🎉', '👍', '😮'];

const ICONS = {
  mic: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v4" />
    </svg>
  ),
  micOff: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 2l20 20M9 9v2a3 3 0 0 0 5 2M15 9V5a3 3 0 0 0-6 0M5 11a7 7 0 0 0 11 5.5M12 18v4" />
    </svg>
  ),
  cam: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="6" width="14" height="12" rx="3" />
      <path d="M16 10l6-3v10l-6-3" />
    </svg>
  ),
  camOff: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 2l20 20M16 12v3a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3h1M10 6h3a3 3 0 0 1 3 3v1l6-3v10" />
    </svg>
  ),
  shr: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="4" width="20" height="13" rx="3" />
      <path d="M12 14V8M9 11l3-3 3 3M8 21h8" />
    </svg>
  ),
  smile: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="12" cy="12" r="10" />
      <path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01" />
    </svg>
  ),
  chat: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-5.6A8 8 0 1 1 21 12z" />
    </svg>
  ),
  ppl: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="9" cy="8" r="4" />
      <path d="M2 21a7 7 0 0 1 14 0M17 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6" />
    </svg>
  ),
  caret: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 15l6-6 6 6" />
    </svg>
  ),
};

function initials(name) {
  return (name || 'G')
    .replace(/\s*\(You\)$/i, '')
    .trim()
    .split(/\s+/)
    .map((s) => s[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

function VideoElement({ stream, muted = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (el && stream) {
      el.muted = muted;
      el.srcObject = stream;
      el.play?.().catch(() => {});
    }
  }, [stream, muted]);
  return <video ref={ref} autoPlay muted={muted} playsInline />;
}

function RemoteAudio({ stream, muted }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (el && stream) {
      el.muted = muted;
      el.volume = muted ? 0 : 1;
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      if (!muted) {
        el.play?.().catch(() => {});
      }
    }
  }, [stream, muted]);
  return <audio ref={ref} autoPlay muted={muted} playsInline />;
}

export default function MeetingRoom() {
  const { roomId } = useParams();
  const navigate = useNavigate();

  const {
    username,
    participantId,
    myLanguage,
    setLanguage,
    voiceGender,
    setVoiceGender,
    hostToken,
    role,
    setRole,
    setHostToken,
    initialMic,
    initialCam,
    setInitialMedia,
    joinStatus,
    setJoinStatus,
    roomSettings,
    setRoomSettings,
    peers,
    upsertPeer,
    removePeer,
    applyRoomState,
    chatMessages,
    addChatMessage,
    markChatDeleted,
    poll,
    setPoll,
    recording,
    setRecording,
    breakoutRooms,
    breakoutsOpen,
    breakoutEndsAt,
    setBreakouts,
    captions,
    addCaption,
  } = useMeetingStore();

  const activePeerId = useMemo(
    () => participantId || `peer-${Math.random().toString(36).substring(2, 9)}`,
    [participantId],
  );
  const activeUsername = useMemo(() => username || 'Guest', [username]);

  const [view, setView] = useState('grid'); // grid | spot | screens
  const [spotPeerId, setSpotPeerId] = useState(null);
  const [page, setPage] = useState(0);
  const [panel, setPanel] = useState(null); // null | chat | ppl | poll
  const panelRef = useRef(null);
  useEffect(() => {
    panelRef.current = panel;
  }, [panel]);
  const [handRaised, setHandRaised] = useState(false);
  const [showRx, setShowRx] = useState(false);
  const [menuOpen, setMenuOpen] = useState(null);
  const [showQr, setShowQr] = useState(false); // null | mic | shr | more
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onPointerDown = (e) => {
      if (!e.target.closest('.menu, .dock')) setMenuOpen(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [menuOpen]);
  const [flyingRx, setFlyingRx] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [seenOtherChat, setSeenOtherChat] = useState(null);
  const otherChatCount = chatMessages.filter(
    (m) => m.sender_id !== activePeerId && !m.deleted,
  ).length;
  useEffect(() => {
    // Baseline: history present at join is not unread. Opening chat marks all seen.
    if (seenOtherChat === null || panel === 'chat') setSeenOtherChat(otherChatCount);
  }, [panel, otherChatCount, seenOtherChat]);
  const unreadChat =
    panel === 'chat' || seenOtherChat === null
      ? 0
      : Math.max(0, otherChatCount - seenOtherChat);
  const [dmTarget, setDmTarget] = useState('');
  const [toast, setToast] = useState('');
  const [clockSec, setClockSec] = useState(0);
  const [soloDeadline, setSoloDeadline] = useState(null);
  const [soloLeftSec, setSoloLeftSec] = useState(null);
  const [hostLeaveModal, setHostLeaveModal] = useState(false);
  const [handoverTarget, setHandoverTarget] = useState('');
  const [leftCall, setLeftCall] = useState(false);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);

  // Local view/audio preferences
  const [capsOpen, setCapsOpen] = useState(true);
  const [showOrig, setShowOrig] = useState(true);
  const [showTr, setShowTr] = useState(true);
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [mirrorSelf, setMirrorSelf] = useState(true);
  const [hideSelf, setHideSelf] = useState(false);
  const [blurBg, setBlurBg] = useState(false);
  const [noiseSupp, setNoiseSupp] = useState(true);
  const [echoCancel, setEchoCancel] = useState(true);
  const [shareAudio, setShareAudio] = useState(false);
  const [devices, setDevices] = useState({ in: [], out: [] });
  const [selectedMic, setSelectedMic] = useState('');
  const [selectedScreenIdx, setSelectedScreenIdx] = useState(0);
  const [orbiVisible, setOrbiVisible] = useState(() => {
    try {
      return localStorage.getItem('orbi.hidden') !== '1';
    } catch {
      return true;
    }
  });
  const [orbiForceOpen, setOrbiForceOpen] = useState(false);

  const audioStreamerRef = useRef(null);
  const chatEndRef = useRef(null);

  const showToast = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3000);
  }, []);

  const spawnFly = useCallback((emoji) => {
    const batch = Array.from({ length: 4 }, (_, k) => ({
      id: `${Date.now()}-${k}-${Math.random()}`,
      emoji,
      left: 34 + Math.random() * 32,
      dx: Math.round(Math.random() * 160 - 80),
      delay: k * 0.12,
    }));
    setFlyingRx((prev) => [...prev, ...batch]);
    setTimeout(() => {
      const ids = new Set(batch.map((b) => b.id));
      setFlyingRx((prev) => prev.filter((item) => !ids.has(item.id)));
    }, 2800);
  }, []);

  const handleCaptionReceived = useCallback(
    (caption) => {
      if (!caption.audio_only) {
        addCaption(caption);
      }
      if (caption.tts_audio && caption.speaker_name !== activeUsername) {
        globalTTSPlayer.playBase64Audio(caption.tts_audio);
      }
    },
    [addCaption, activeUsername],
  );

  const handleSyncEvent = useCallback(
    (msg) => {
      switch (msg.type) {
        case 'room_state':
          applyRoomState(msg.state);
          if (msg.self_role) setRole(msg.self_role);
          setSoloDeadline(msg.state?.solo_deadline || null);
          break;
        case 'solo_timer':
          setSoloDeadline(msg.deadline || null);
          break;
        case 'peer_joined':
          if (msg.peer) upsertPeer(msg.peer);
          break;
        case 'peer_updated':
          if (msg.peer) {
            upsertPeer(msg.peer);
            if (msg.peer_id === activePeerId) {
              setRole(msg.peer.role);
              setHandRaised(!!msg.peer.hand);
            }
          }
          break;
        case 'peer_left':
          removePeer(msg.peer_id);
          break;
        case 'settings_updated':
          setRoomSettings(msg.settings);
          break;
        case 'chat_message':
          if (msg.message) {
            addChatMessage(msg.message);
            if (msg.message.sender_id !== activePeerId && panelRef.current !== 'chat') {
              showToast(`New message from ${msg.message.sender_name || 'Participant'}`);
            }
          }
          break;
        case 'chat_deleted':
          markChatDeleted(msg.message_id);
          break;
        case 'reaction':
          if (msg.emoji) spawnFly(msg.emoji);
          break;
        case 'poll_update':
          setPoll(msg.poll);
          if (msg.poll?.active) showToast(`New poll: ${msg.poll.question}`);
          break;
        case 'recording_updated':
          setRecording(msg.recording);
          if (msg.recording?.status === 'on') {
            showToast('Recording started. Everyone is being recorded.');
          } else if (msg.recording?.status === 'idle') {
            showToast('Recording stopped.');
          }
          break;
        case 'breakout_updated':
          setBreakouts(msg);
          if (msg.breakouts_open) showToast('Breakout rooms are now open.');
          break;
        case 'breakout_broadcast':
          showToast(`Host broadcast: ${msg.message}`);
          break;
        case 'waiting_status':
          if (msg.status === 'admitted') {
            setJoinStatus('joined');
            showToast('You were admitted to the meeting.');
          } else if (msg.status === 'denied') {
            setJoinStatus('denied');
          }
          break;
        case 'host_action':
          if (msg.action === 'ask_unmute') {
            showToast(`${msg.from || 'Host'} is asking you to unmute.`);
          } else if (msg.action === 'ask_video') {
            showToast(`${msg.from || 'Host'} is asking you to start your video.`);
          }
          break;
        case 'host_transferred':
          if (msg.host_token) {
            setHostToken(msg.host_token);
            showToast('You are now the host of this meeting.');
          }
          break;
        case 'removed':
          setJoinStatus('removed');
          break;
        case 'meeting_ended':
          setJoinStatus('ended');
          break;
        case 'error':
          if (msg.detail) showToast(msg.detail);
          break;
        default:
          break;
      }
    },
    [
      activePeerId,
      addChatMessage,
      applyRoomState,
      markChatDeleted,
      removePeer,
      setBreakouts,
      setHostToken,
      setJoinStatus,
      setPoll,
      setRecording,
      setRole,
      setRoomSettings,
      showToast,
      spawnFly,
      upsertPeer,
    ],
  );

  const {
    localStream,
    screenStream,
    remotePeers,
    remoteScreens,
    isAudioMuted,
    isVideoMuted,
    isSpeaking,
    mediaError,
    connectionStatus,
    networkQuality,
    toggleAudio,
    toggleVideo,
    startScreenShare,
    stopScreenShare,
    updateAudioConstraints,
    sendSync,
    signalingClient,
  } = usePeerConnection({
    roomCode: roomId,
    peerId: activePeerId,
    username: activeUsername,
    language: myLanguage,
    voiceGender,
    hostToken,
    initialMic,
    initialCam,
    onCaptionReceived: handleCaptionReceived,
    onSyncEvent: handleSyncEvent,
  });

  // Surface camera/mic errors and unlock Web Audio on first tap
  useEffect(() => {
    if (mediaError) showToast(mediaError);
  }, [mediaError, showToast]);

  useEffect(() => {
    const unlock = () => globalTTSPlayer.unlock();
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);

  // Online/offline listener
  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Meeting clock + solo timeout countdown
  useEffect(() => {
    const t = setInterval(() => {
      setClockSec((s) => s + 1);
      if (soloDeadline) {
        const rem = Math.max(0, Math.ceil(soloDeadline - Date.now() / 1000));
        setSoloLeftSec(rem);
      } else {
        setSoloLeftSec(null);
      }
    }, 1000);
    return () => clearInterval(t);
  }, [soloDeadline]);

  // Start microphone chunk streaming to Whisper/MT/TTS backend
  useEffect(() => {
    if (localStream && joinStatus === 'joined') {
      const streamer = new AudioStreamingClient({
        roomCode: roomId,
        peerId: activePeerId,
        speakerName: activeUsername,
      });
      streamer.setMuted(isAudioMuted);
      streamer.start(localStream);
      audioStreamerRef.current = streamer;
      return () => streamer.stop();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localStream, roomId, activePeerId, activeUsername, joinStatus]);

  useEffect(() => {
    if (audioStreamerRef.current) {
      audioStreamerRef.current.setMuted(isAudioMuted);
    }
    setInitialMedia({ mic: !isAudioMuted });
  }, [isAudioMuted, setInitialMedia]);

  useEffect(() => {
    setInitialMedia({ cam: !isVideoMuted });
  }, [isVideoMuted, setInitialMedia]);

  // Scroll chat to bottom
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages, panel]);

  const handleToggleHand = useCallback(() => {
    const next = !handRaised;
    setHandRaised(next);
    sendSync({ type: 'state_update', hand: next });
  }, [handRaised, sendSync]);

  // Keyboard shortcuts: M = mute, V = camera, H = raise hand
  useEffect(() => {
    const onKey = (e) => {
      if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'm') toggleAudio();
      else if (k === 'v') toggleVideo();
      else if (k === 'h') handleToggleHand();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleAudio, toggleVideo, handleToggleHand]);

  const loadAudioDevices = async () => {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      setDevices({
        in: all.filter((d) => d.kind === 'audioinput'),
        out: all.filter((d) => d.kind === 'audiooutput'),
      });
    } catch {
      // ignore
    }
  };

  const handleLanguageChange = (newLang) => {
    setLanguage(newLang);
    if (signalingClient) {
      sendLanguageUpdate(signalingClient, newLang);
    }
    sendSync({ type: 'language_update', target_lang: newLang, voice_gender: voiceGender });
  };

  const handleToggleVoiceGender = () => {
    const next = voiceGender === 'female' ? 'male' : 'female';
    setVoiceGender(next);
    sendSync({ type: 'language_update', target_lang: myLanguage, voice_gender: next });
    showToast(`Translated voice: ${next === 'male' ? 'Male' : 'Female'}`);
  };

  const handleShareToggle = async () => {
    if (screenStream) {
      await stopScreenShare();
    } else {
      const ok = await startScreenShare({ shareAudio });
      if (ok) setView('screens');
    }
  };

  const handleLeave = async () => {
    const realOthers = peers.filter(
      (p) => p.peer_id !== activePeerId && !p.peer_id.endsWith('-hostctl'),
    );
    if (role === 'host') {
      if (realOthers.length === 0) {
        sendSync({ type: 'host_action', action: 'end_meeting' });
        return;
      }
      const cohost = realOthers.find((p) => p.role === 'cohost');
      if (cohost) {
        sendSync({ type: 'host_action', action: 'leave_as_host', target_peer_id: cohost.peer_id });
        if (screenStream) await stopScreenShare();
        setLeftCall(true);
        return;
      }
      setHandoverTarget(realOthers[0].peer_id);
      setHostLeaveModal(true);
      return;
    }
    try {
      await leaveMeeting(roomId, participantId, activeUsername);
    } catch {
      // ignore
    }
    if (screenStream) await stopScreenShare();
    setLeftCall(true);
  };

  const handleSendChat = (e) => {
    e.preventDefault();
    const txt = chatInput.trim();
    if (!txt) return;
    sendSync({ type: 'chat_send', text: txt, target_peer_id: dmTarget || null });
    setChatInput('');
  };

  const handleDownloadTranscript = async () => {
    try {
      const txt = await exportTranscriptTxt(roomId);
      const blob = new Blob([txt], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `voxbabel-transcript-${roomId}.txt`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      showToast('No transcript available yet.');
    }
  };

  // Build unified participant tiles list
  const allTiles = useMemo(() => {
    const peerMap = new Map(peers.map((p) => [p.peer_id, p]));
    const selfMeta = peerMap.get(activePeerId) || {};
    const list = [];
    if (!hideSelf) {
      list.push({
        id: activePeerId,
        name: `${activeUsername} (You)`,
        stream: localStream,
        isSelf: true,
        mic: !isAudioMuted,
        cam: !isVideoMuted && !!localStream?.getVideoTracks()[0],
        speaking: isSpeaking,
        hand: handRaised,
        share: !!screenStream,
        spotlight: !!selfMeta.spotlight,
        role: role,
        bg: selfMeta.bg || 'linear-gradient(145deg,#4a5576,#2e3550)',
      });
    }
    // Merge remote peers from both WS room_state and WebRTC remotePeers
    const remoteIds = new Set([...Object.keys(remotePeers), ...peers.map((p) => p.peer_id)]);
    remoteIds.forEach((pid) => {
      if (pid === activePeerId || pid.endsWith('-hostctl')) return;
      const rtc = remotePeers[pid];
      const meta = peerMap.get(pid) || {};
      list.push({
        id: pid,
        name: meta.username || rtc?.username || 'Participant',
        stream: rtc?.stream || null,
        isSelf: false,
        mic: meta.mic !== undefined ? meta.mic : true,
        cam: meta.cam !== undefined ? meta.cam : !!rtc?.stream?.getVideoTracks().length,
        speaking: !!meta.speaking,
        hand: !!meta.hand,
        share: !!meta.share,
        spotlight: !!meta.spotlight,
        role: meta.role || 'member',
        iceState: rtc?.iceState || null,
        bg: meta.bg ? `linear-gradient(145deg,${meta.bg})` : 'linear-gradient(145deg,#3f5560,#27373f)',
      });
    });
    return list;
  }, [
    peers,
    activePeerId,
    activeUsername,
    hideSelf,
    localStream,
    isAudioMuted,
    isVideoMuted,
    isSpeaking,
    handRaised,
    screenStream,
    role,
    remotePeers,
  ]);

  // Paging for >6 participants
  const PAGE_SIZE = 6;
  const totalPages = Math.max(1, Math.ceil(allTiles.length / PAGE_SIZE));
  const visibleTiles =
    view === 'spot' ? allTiles.slice(0, 7) : allTiles.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  // Screens list
  const activeScreens = useMemo(() => {
    const arr = [];
    if (screenStream) {
      arr.push({ id: activePeerId, who: `${activeUsername} (You)`, stream: screenStream, isSelf: true });
    }
    Object.entries(remoteScreens).forEach(([pid, data]) => {
      arr.push({ id: pid, who: data.username || 'Participant', stream: data.stream, isSelf: false });
    });
    return arr;
  }, [screenStream, activePeerId, activeUsername, remoteScreens]);

  const latestCaption = captions[captions.length - 1] || null;
  const capsListRef = useRef(null);
  useEffect(() => {
    const el = capsListRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [captions.length, capsOpen]);
  const isPrivileged = role === 'host' || role === 'cohost';
  const stageClass =
    view === 'spot'
      ? 'stage spot'
      : `stage ${
          visibleTiles.length <= 1 ? 'g1' : visibleTiles.length === 2 ? 'g2' : visibleTiles.length <= 4 ? 'g4' : ''
        }`;

  const clockStr = `${String(Math.floor(clockSec / 60)).padStart(2, '0')}:${String(clockSec % 60).padStart(2, '0')}`;
  const myBreakout = peers.find((p) => p.peer_id === activePeerId)?.breakout_room;

  return (
    <div className={allTiles.length > 6 ? 'low-blur' : ''}>
      <div className="scene">
        <div className="blob b1" />
        <div className="blob b2" />
        <div className="blob b3" />
        <div className="grain" />
      </div>

      <div className="app">
        {/* Top Bar */}
        <header className="top">
          <div className="grp">
            <div className="glass pill">
              <span
                className={`dot ${isOffline ? 'warn' : connectionStatus === 'connected' ? 'live' : ''}`}
                title={`Connection: ${connectionStatus}, Network: ${networkQuality}`}
              />
              <b>{roomSettings?.title || 'VoxBabel'}</b>
              <span className="dim">{clockStr}</span>
              {isPrivileged && <span className="hostchip">{role === 'host' ? 'Host' : 'Co-host'}</span>}
            </div>
            <button
              type="button"
              className="glass pill"
              aria-label="Show QR code to join"
              onClick={() => setShowQr((v) => !v)}
              style={{ cursor: 'pointer', color: 'inherit' }}
            >
              ▦ QR
            </button>
            {showQr && (
              <div
                className="glass"
                style={{ position: 'absolute', top: 64, left: 16, zIndex: 60, padding: 14, borderRadius: 16, textAlign: 'center' }}
              >
                <img
                  alt={`QR code to join meeting ${roomId}`}
                  width={200}
                  height={200}
                  style={{ borderRadius: 12, background: '#fff', padding: 8, display: 'block' }}
                  src={`https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(`${window.location.origin}/?code=${roomId}`)}`}
                />
                <div style={{ fontSize: 13, marginTop: 8 }}>Scan to join · {roomId}</div>
                <button type="button" className="x" aria-label="Close QR code" onClick={() => setShowQr(false)}>
                  ✕
                </button>
              </div>
            )}

            {recording?.status === 'on' && (
              <div className="glass pill badge">
                <span className="dot" />
                <b>Recording</b>
              </div>
            )}
            {screenStream && (
              <div className="glass pill badge">
                <b>You’re sharing your screen</b>
              </div>
            )}
            {breakoutsOpen && myBreakout && (
              <div className="glass pill" style={{ background: 'rgba(110,168,255,0.28)' }}>
                <b>{myBreakout}</b>
                {breakoutEndsAt && (
                  <span className="dim">
                    {Math.max(0, Math.ceil((breakoutEndsAt - Date.now() / 1000) / 60))}m left
                  </span>
                )}
              </div>
            )}
            {(isOffline || connectionStatus === 'reconnecting') && (
              <div className="glass pill badge">
                <b>{isOffline ? 'Offline' : 'Reconnecting…'}</b>
              </div>
            )}
            {soloLeftSec !== null && (
              <div className="glass pill" style={{ gap: 8 }}>
                <span className="dim">
                  Solo timeout {String(Math.floor(soloLeftSec / 60)).padStart(2, '0')}:
                  {String(soloLeftSec % 60).padStart(2, '0')}
                </span>
                <button
                  type="button"
                  className="chip"
                  onClick={() => {
                    sendSync({ type: 'extend_solo_timer' });
                    showToast('Extended solo meeting time by 5 minutes.');
                  }}
                >
                  +5 min
                </button>
              </div>
            )}
          </div>

          <div className="glass seg" role="group" aria-label="Layout">
            <button type="button" aria-pressed={view === 'grid'} onClick={() => setView('grid')}>
              Grid
            </button>
            <button type="button" aria-pressed={view === 'spot'} onClick={() => setView('spot')}>
              Spotlight
            </button>
            <button type="button" aria-pressed={view === 'screens'} onClick={() => setView('screens')}>
              Screens {activeScreens.length > 0 ? `(${activeScreens.length})` : ''}
            </button>
          </div>
        </header>

        {/* Video Stage (Grid / Spotlight) */}
        {view !== 'screens' && (
          <main className={`${stageClass} ${panel ? 'panel' : ''}`}>
            {visibleTiles.map((t) => {
              const isMain =
                view === 'spot' &&
                (spotPeerId ? t.id === spotPeerId : t.spotlight || t.id === visibleTiles[0]?.id);
              return (
                <div
                  key={t.id}
                  className={`tile ${t.speaking ? 'speaking' : ''} ${t.isSelf && mirrorSelf ? 'mirror' : ''} ${
                    t.isSelf && blurBg ? 'cam-blur' : ''
                  } ${isMain ? 'main' : ''}`}
                  style={{ '--bg': t.bg }}
                  onClick={() => {
                    if (view === 'spot') setSpotPeerId(t.id);
                  }}
                >
                  {!t.isSelf && t.stream && <RemoteAudio stream={t.stream} muted={ttsEnabled} />}
                  {t.cam && t.stream ? (
                    <VideoElement stream={t.stream} muted />
                  ) : (
                    <div className="av">{initials(t.name)}</div>
                  )}
                  {t.hand && <div className="hand">✋</div>}
                  {t.share && <div className="glass share-banner">Sharing screen</div>}
                  <div className="glass tag">
                    <span className={t.mic ? '' : 'off'}>{t.mic ? ICONS.mic : ICONS.micOff}</span>
                    <span>{t.name}</span>
                    {!t.isSelf && (t.iceState === 'failed' || t.iceState === 'disconnected') && (
                      <span title="Camera/original voice media not connected">⚠ media</span>
                    )}
                  </div>
                </div>
              );
            })}
            {allTiles.length > PAGE_SIZE && view === 'grid' && (
              <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'center', gap: 8 }}>
                <button
                  type="button"
                  className="chip"
                  disabled={page === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                >
                  ‹ Prev
                </button>
                <span className="dim" style={{ fontSize: 13 }}>
                  Page {page + 1} / {totalPages}
                </span>
                <button
                  type="button"
                  className="chip"
                  disabled={page + 1 >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                >
                  Next ›
                </button>
              </div>
            )}
          </main>
        )}

        {/* Shared Screens View */}
        {view === 'screens' && (
          <section
            className={`screens ${panel ? 'panel' : ''}`}
            style={activeScreens.length === 0 ? { gridTemplateColumns: '1fr', gridTemplateRows: '1fr' } : undefined}
            aria-label="Shared screens"
          >
            <div className="mainwrap">
              {activeScreens.length > 0 ? (
                <div className="glass win">
                  <div className="scr">
                    <VideoElement
                      stream={activeScreens[Math.min(selectedScreenIdx, activeScreens.length - 1)].stream}
                      muted
                    />
                  </div>
                  <div className="glass bar">
                    <span className="dot" />
                    <span>
                      {activeScreens[Math.min(selectedScreenIdx, activeScreens.length - 1)].who} is sharing
                    </span>
                    <span className="sep" />
                    <button
                      type="button"
                      className="x"
                      onClick={() =>
                        setSelectedScreenIdx((i) => (i - 1 + activeScreens.length) % activeScreens.length)
                      }
                    >
                      ‹
                    </button>
                    <span className="dim">
                      {Math.min(selectedScreenIdx, activeScreens.length - 1) + 1} / {activeScreens.length}
                    </span>
                    <button
                      type="button"
                      className="x"
                      onClick={() => setSelectedScreenIdx((i) => (i + 1) % activeScreens.length)}
                    >
                      ›
                    </button>
                    <button
                      type="button"
                      className="chip"
                      aria-label="Full screen shared screen"
                      style={{ minHeight: 40, padding: '8px 14px' }}
                      onClick={(e) => {
                        const win = e.currentTarget.closest('.win');
                        const video = win?.querySelector('video');
                        if (win?.requestFullscreen) win.requestFullscreen().catch(() => {});
                        else if (video?.webkitEnterFullscreen) video.webkitEnterFullscreen();
                      }}
                    >
                      ⛶ Full screen
                    </button>
                  </div>
                </div>
              ) : (
                <div className="glass empty-scr">
                  <b>No one is sharing</b>
                  <p className="dim">Shared screens appear here, up to {roomSettings?.max_screens || 4} at once.</p>
                  <button type="button" onClick={handleShareToggle}>
                    Share my screen
                  </button>
                </div>
              )}
            </div>
            {activeScreens.length > 0 && (
              <div className="rail">
                {activeScreens.map((s, idx) => (
                  <button
                    key={s.id}
                    type="button"
                    className="glass sel"
                    aria-pressed={idx === selectedScreenIdx}
                    onClick={() => setSelectedScreenIdx(idx)}
                  >
                    <VideoElement stream={s.stream} muted />
                    <div style={{ fontSize: 12, marginTop: 4 }}>{s.who}</div>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Live Captions Bar */}
        {capsOpen && roomSettings?.captions_enabled !== false && (
          <div className={`glass caps ${panel ? 'panel' : ''}`} role="region" aria-label="Live captions">
            <div className="ch">
              <span className="cn">{latestCaption ? latestCaption.speaker_name : 'Live Captions'}</span>
              <span className="dim">
                {latestCaption
                  ? `${latestCaption.source_lang?.toUpperCase()} → ${myLanguage.toUpperCase()}`
                  : `Auto → ${myLanguage.toUpperCase()}`}
              </span>
              <span className="grow" />
              <select
                aria-label="Caption language"
                className="chip"
                style={{ background: 'rgba(0,0,0,0.35)', color: '#fff' }}
                value={myLanguage}
                onChange={(e) => handleLanguageChange(e.target.value)}
              >
                {LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code} style={{ background: '#121728' }}>
                    {l.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="chip"
                aria-pressed={showOrig}
                onClick={() => setShowOrig((v) => !v)}
              >
                Original
              </button>
              <button
                type="button"
                className="chip"
                aria-pressed={showTr}
                onClick={() => setShowTr((v) => !v)}
              >
                Translation
              </button>
              <button
                type="button"
                className="chip"
                aria-pressed={ttsEnabled}
                onClick={() => {
                  const next = !ttsEnabled;
                  setTtsEnabled(next);
                  globalTTSPlayer.setEnabled(next);
                  if (next) globalTTSPlayer.unlock();
                  showToast(next ? 'Translated voice enabled' : 'Original call audio enabled');
                }}
              >
                {ttsEnabled ? 'Voice On' : 'Voice Off'}
              </button>
              {ttsEnabled && (
                <button
                  type="button"
                  className="chip"
                  aria-label="Switch translated voice gender"
                  onClick={handleToggleVoiceGender}
                >
                  {voiceGender === 'male' ? 'Male' : 'Female'}
                </button>
              )}
              <button type="button" className="x" aria-label="Hide captions" onClick={() => setCapsOpen(false)}>
                ✕
              </button>
            </div>
            <div className="ct" aria-live="polite" ref={capsListRef}>
              {captions.length === 0 && (
                <p className="orig">{mediaError || 'Listening for speech…'}</p>
              )}
              {captions.map((c, i) => (
                <div className="cap-item" key={`${c.speaker_name}-${i}`}>
                  <div className="cap-who">
                    {c.speaker_name} · {c.source_lang?.toUpperCase()} → {myLanguage.toUpperCase()}
                  </div>
                  {showOrig && (
                    <p className="orig" dir="auto">
                      <span className="cap-label">Original</span> {c.original_text}
                    </p>
                  )}
                  {showTr && (
                    <p className="tr" dir="auto">
                      <span className="cap-label">Translation</span> {c.translated_text}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Control Dock */}
        <div className="dockwrap">
          {showRx && (
            <div className="glass rx">
              {REACTIONS.map((e) => (
                <button
                  key={e}
                  type="button"
                  aria-label={`React ${e}`}
                  onClick={() => {
                    sendSync({ type: 'reaction', emoji: e });
                    setShowRx(false);
                  }}
                >
                  {e}
                </button>
              ))}
            </div>
          )}

          <nav className="glass dock" aria-label="Meeting controls">
            <div className="split">
              <button
                type="button"
                className={`btn ${isAudioMuted ? 'warn' : ''}`}
                aria-label={isAudioMuted ? 'Unmute microphone (M)' : 'Mute microphone (M)'}
                onClick={toggleAudio}
              >
                {isAudioMuted ? ICONS.micOff : ICONS.mic}
              </button>
              <button
                type="button"
                className="caret hide-m"
                aria-label="Audio options"
                aria-haspopup="menu"
                aria-expanded={menuOpen === 'mic'}
                onClick={() => {
                  loadAudioDevices();
                  setMenuOpen((m) => (m === 'mic' ? null : 'mic'));
                }}
              >
                {ICONS.caret}
              </button>
            </div>

            <button
              type="button"
              className={`btn ${isVideoMuted ? 'warn' : ''}`}
              aria-label={isVideoMuted ? 'Turn camera on (V)' : 'Turn camera off (V)'}
              onClick={toggleVideo}
            >
              {isVideoMuted ? ICONS.camOff : ICONS.cam}
            </button>

            <div className="split hide-m">
              <button
                type="button"
                className={`btn ${screenStream ? 'on' : ''}`}
                aria-label="Share screen"
                onClick={handleShareToggle}
              >
                {ICONS.shr}
              </button>
              <button
                type="button"
                className="caret"
                aria-label="Share options"
                aria-haspopup="menu"
                aria-expanded={menuOpen === 'shr'}
                onClick={() => setMenuOpen((m) => (m === 'shr' ? null : 'shr'))}
              >
                {ICONS.caret}
              </button>
            </div>

            <button
              type="button"
              className="btn"
              aria-label="More options"
              aria-haspopup="menu"
              aria-expanded={menuOpen === 'more'}
              onClick={() => setMenuOpen((m) => (m === 'more' ? null : 'more'))}
            >
              <b style={{ fontSize: 20, letterSpacing: 1 }}>···</b>
            </button>

            <span className="sep hide-m" />

            <button type="button" className="btn hide-m" aria-label="Reactions" onClick={() => setShowRx((v) => !v)}>
              {ICONS.smile}
            </button>

            <button
              type="button"
              className={`btn hide-m ${handRaised ? 'on' : ''}`}
              aria-label="Raise hand (H)"
              onClick={handleToggleHand}
            >
              ✋
            </button>

            <button
              type="button"
              className={`btn ${panel === 'chat' ? 'on' : ''}`}
              style={{ position: 'relative' }}
              aria-label={unreadChat > 0 ? `Chat, ${unreadChat} unread` : 'Chat'}
              onClick={() => setPanel((p) => (p === 'chat' ? null : 'chat'))}
            >
              {ICONS.chat}
              {unreadChat > 0 && (
                <span
                  style={{
                    position: 'absolute',
                    top: -4,
                    right: -4,
                    minWidth: 18,
                    height: 18,
                    padding: '0 5px',
                    borderRadius: 999,
                    background: '#e5484d',
                    color: '#fff',
                    fontSize: 11,
                    fontWeight: 700,
                    lineHeight: '18px',
                    textAlign: 'center',
                  }}
                >
                  {unreadChat > 9 ? '9+' : unreadChat}
                </span>
              )}
            </button>

            <button
              type="button"
              className={`btn hide-m ${panel === 'ppl' ? 'on' : ''}`}
              aria-label="Participants"
              onClick={() => setPanel((p) => (p === 'ppl' ? null : 'ppl'))}
            >
              {ICONS.ppl}
            </button>

            {poll && (
              <button
                type="button"
                className={`btn ${panel === 'poll' ? 'on' : ''}`}
                aria-label="Poll"
                onClick={() => setPanel((p) => (p === 'poll' ? null : 'poll'))}
              >
                📊
              </button>
            )}

            <button
              type="button"
              className={`btn ${capsOpen ? 'on' : ''}`}
              aria-label="Captions"
              onClick={() => setCapsOpen((v) => !v)}
            >
              <b style={{ fontSize: 13 }}>CC</b>
            </button>

            <span className="sep hide-m" />

            <button type="button" className="btn leave" onClick={handleLeave}>
              Leave
            </button>
          </nav>
        </div>
      </div>

      {/* Popover Menus */}
      {menuOpen === 'mic' && (
        <div className="glass menu" style={{ left: '50%', bottom: 96, transform: 'translateX(-50%)' }}>
          <div className="mh">Microphone</div>
          <select
            value={selectedMic}
            onChange={(e) => {
              setSelectedMic(e.target.value);
              updateAudioConstraints({
                deviceId: e.target.value,
                noiseSuppression: noiseSupp,
                echoCancellation: echoCancel,
              });
            }}
          >
            <option value="">Default microphone</option>
            {devices.in.map((d, i) => (
              <option key={d.deviceId || i} value={d.deviceId}>
                {d.label || `Microphone ${i + 1}`}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="mi"
            onClick={() => {
              const next = !noiseSupp;
              setNoiseSupp(next);
              updateAudioConstraints({ noiseSuppression: next, echoCancellation: echoCancel });
            }}
          >
            <span>Noise suppression</span>
            <span className="tg" aria-checked={noiseSupp}>
              <i />
            </span>
          </button>
          <button
            type="button"
            className="mi"
            onClick={() => {
              const next = !echoCancel;
              setEchoCancel(next);
              updateAudioConstraints({ noiseSuppression: noiseSupp, echoCancellation: next });
            }}
          >
            <span>Echo cancellation</span>
            <span className="tg" aria-checked={echoCancel}>
              <i />
            </span>
          </button>
          <div className="md" />
          <button
            type="button"
            className="mi"
            onClick={() => {
              sendSync({ type: 'request_unmute' });
              showToast('Sent unmute request to host.');
              setMenuOpen(null);
            }}
          >
            <span>Request host to unmute</span>
          </button>
        </div>
      )}

      {menuOpen === 'shr' && (
        <div className="glass menu" style={{ left: '50%', bottom: 96, transform: 'translateX(-50%)' }}>
          <div className="mh">Screen Share Options</div>
          <button type="button" className="mi" onClick={() => setShareAudio((v) => !v)}>
            <span>Share computer audio</span>
            <span className="tg" aria-checked={shareAudio}>
              <i />
            </span>
          </button>
          <div className="mh">Up to {roomSettings?.max_screens || 4} screens can be shared at once.</div>
        </div>
      )}

      {menuOpen === 'more' && (
        <div className="glass menu grid" style={{ left: '50%', bottom: 96, transform: 'translateX(-50%)' }}>
          <div className="mh">Meeting {roomId}</div>
          <div className="mgrid">
            <button
              type="button"
              className="bb show-m"
              aria-pressed={panel === 'ppl'}
              onClick={() => {
                setPanel((p) => (p === 'ppl' ? null : 'ppl'));
                setMenuOpen(null);
              }}
            >
              <i>👥</i>
              <span>People ({allTiles.length})</span>
            </button>
            <button
              type="button"
              className="bb show-m"
              aria-pressed={handRaised}
              onClick={() => {
                handleToggleHand();
                setMenuOpen(null);
              }}
            >
              <i>✋</i>
              <span>{handRaised ? 'Lower hand' : 'Raise hand'}</span>
            </button>
            <button
              type="button"
              className="bb show-m"
              onClick={() => {
                setShowRx(true);
                setMenuOpen(null);
              }}
            >
              <i>😊</i>
              <span>React</span>
            </button>
            <button
              type="button"
              className="bb show-m"
              aria-pressed={!!screenStream}
              onClick={() => {
                handleShareToggle();
                setMenuOpen(null);
              }}
            >
              <i>🖥</i>
              <span>{screenStream ? 'Stop share' : 'Share'}</span>
            </button>
            <button
              type="button"
              className="bb show-m"
              onClick={() => {
                loadAudioDevices();
                setMenuOpen('mic');
              }}
            >
              <i>🎚</i>
              <span>Audio</span>
            </button>
            {isPrivileged && (
              <button
                type="button"
                className="bb"
                onClick={() => {
                  setMenuOpen(null);
                  window.open(`/host/${roomId}`, '_blank');
                }}
              >
                <i>🛡️</i>
                <span>Host tools</span>
              </button>
            )}
            <button
              type="button"
              className="bb"
              onClick={async () => {
                const inviteUrl = `${window.location.origin}/?code=${encodeURIComponent(roomId)}`;
                try {
                  await navigator.clipboard.writeText(inviteUrl);
                  showToast('Invite link copied.');
                } catch {
                  showToast(`Code: ${roomId}`);
                }
                setMenuOpen(null);
              }}
            >
              <i>🔗</i>
              <span>Copy invite</span>
            </button>
            {isPrivileged && (
              <button
                type="button"
                className="bb rec"
                aria-pressed={recording?.status === 'on'}
                onClick={() => {
                  sendSync({
                    type: 'host_action',
                    action: 'recording',
                    state: recording?.status === 'on' ? 'stop' : 'start',
                  });
                  setMenuOpen(null);
                }}
              >
                <i>⏺</i>
                <span>{recording?.status === 'on' ? 'Stop rec' : 'Record'}</span>
              </button>
            )}
            <button
              type="button"
              className="bb"
              aria-pressed={mirrorSelf}
              onClick={() => setMirrorSelf((v) => !v)}
            >
              <i>⇄</i>
              <span>Mirror video</span>
            </button>
            <button
              type="button"
              className="bb"
              aria-pressed={hideSelf}
              onClick={() => setHideSelf((v) => !v)}
            >
              <i>👁</i>
              <span>{hideSelf ? 'Show me' : 'Hide me'}</span>
            </button>
            <button
              type="button"
              className="bb"
              aria-pressed={blurBg}
              onClick={() => setBlurBg((v) => !v)}
            >
              <i>🫧</i>
              <span>Blur video</span>
            </button>
            <button type="button" className="bb" onClick={handleDownloadTranscript}>
              <i>📄</i>
              <span>Transcript</span>
            </button>
            <button
              type="button"
              className="bb"
              onClick={() => {
                if (window.innerWidth <= 760) {
                  setOrbiForceOpen(true);
                } else {
                  setOrbiVisible((v) => !v);
                }
                setMenuOpen(null);
              }}
            >
              <i>✦</i>
              <span>Ask Orbi</span>
            </button>
          </div>
        </div>
      )}

      {/* Side Panel (Chat / Participants / Poll) */}
      {panel && (
        <aside className="glass side" aria-label="Side panel">
          <h2>
            <span>
              {panel === 'chat'
                ? 'Chat'
                : panel === 'poll'
                ? 'Live Poll'
                : `Participants (${allTiles.length})`}
            </span>
            <button type="button" className="x" onClick={() => setPanel(null)}>
              ✕
            </button>
          </h2>

          {panel === 'chat' && (
            <>
              <div className="msgs">
                {chatMessages.length === 0 && (
                  <p className="dim" style={{ fontSize: 13 }}>
                    No messages yet.
                  </p>
                )}
                {chatMessages.map((m) => (
                  <div key={m.id} className={`msg ${m.sender_id === activePeerId ? 'me' : ''}`}>
                    {m.sender_id !== activePeerId && <small>{m.sender_name}</small>}
                    <span>{m.text}</span>
                    {isPrivileged && !m.deleted && (
                      <button
                        type="button"
                        className="dim"
                        style={{ marginLeft: 8, fontSize: 11 }}
                        onClick={() => sendSync({ type: 'chat_delete', message_id: m.id })}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                ))}
                <div ref={chatEndRef} />
              </div>
              {roomSettings?.allow_dm !== false && peers.length > 1 && (
                <div style={{ padding: '0 12px' }}>
                  <select
                    className="fld"
                    style={{ padding: '6px 10px', fontSize: 12 }}
                    value={dmTarget}
                    onChange={(e) => setDmTarget(e.target.value)}
                  >
                    <option value="">To: Everyone</option>
                    {peers
                      .filter((p) => p.peer_id !== activePeerId)
                      .map((p) => (
                        <option key={p.peer_id} value={p.peer_id}>
                          DM: {p.username}
                        </option>
                      ))}
                  </select>
                </div>
              )}
              <form className="send" onSubmit={handleSendChat}>
                <input
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Message everyone"
                />
                <button type="submit">➤</button>
              </form>
            </>
          )}

          {panel === 'ppl' && (
            <div className="plist">
              {allTiles.map((t) => (
                <div key={t.id} className="prow-sm">
                  <i style={{ '--bg': t.bg }}>{initials(t.name)}</i>
                  <span>
                    {t.name}
                    {t.role === 'host' ? ' · Host' : t.role === 'cohost' ? ' · Co-host' : ''}
                  </span>
                  {isPrivileged && !t.isSelf && (
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        type="button"
                        className="chip"
                        onClick={() =>
                          sendSync({ type: 'host_action', action: 'mute', target_peer_id: t.id })
                        }
                      >
                        Mute
                      </button>
                      <button
                        type="button"
                        className="chip"
                        onClick={() =>
                          sendSync({ type: 'host_action', action: 'remove', target_peer_id: t.id, ban: true })
                        }
                      >
                        ✕
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {panel === 'poll' && poll && (
            <div className="plist">
              <b style={{ fontSize: 16 }}>{poll.question}</b>
              {poll.options.map((opt, idx) => {
                const pct = poll.total_votes
                  ? Math.round((poll.counts[idx] / poll.total_votes) * 100)
                  : 0;
                return (
                  <div key={idx} style={{ display: 'grid', gap: 4 }}>
                    <button
                      type="button"
                      className="chip"
                      style={{ textAlign: 'left', padding: '10px 12px' }}
                      disabled={!poll.active}
                      onClick={() => sendSync({ type: 'poll_vote', option_index: idx })}
                    >
                      {opt} — {poll.counts[idx]} ({pct}%)
                    </button>
                    <div className="bar-prog">
                      <i style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
              <p className="dim" style={{ fontSize: 12 }}>
                {poll.anonymous ? 'Anonymous poll' : 'Named poll'} ·{' '}
                {poll.active ? 'Click an option to vote' : 'Poll ended'}
              </p>
            </div>
          )}
        </aside>
      )}

      {/* Flying Reactions */}
      {flyingRx.map((r) => (
        <div
          key={r.id}
          className="fly"
          style={{
            left: `${r.left}vw`,
            bottom: 110,
            '--dx': `${r.dx}px`,
            animationDelay: `${r.delay || 0}s`,
          }}
        >
          {r.emoji}
        </div>
      ))}

      {/* Toast */}
      {toast && (
        <div className="toast glass" role="status">
          {toast}
        </div>
      )}

      {/* Host Leave / Handover Modal */}
      {hostLeaveModal && (
        <div className="modal" role="dialog" aria-modal="true">
          <div className="glass mbox">
            <h2>Leave or end meeting?</h2>
            <p>
              You are the host and no co-host is assigned. Choose a new host before leaving, or end
              the meeting for everyone.
            </p>
            <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
              New host:
              <select
                className="fld"
                value={handoverTarget}
                onChange={(e) => setHandoverTarget(e.target.value)}
              >
                {peers
                  .filter((p) => p.peer_id !== activePeerId && !p.peer_id.endsWith('-hostctl'))
                  .map((p) => (
                    <option key={p.peer_id} value={p.peer_id}>
                      {p.username}
                    </option>
                  ))}
              </select>
            </label>
            <div className="mrow">
              <button type="button" className="btnp sm" onClick={() => setHostLeaveModal(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btnp sm"
                disabled={!handoverTarget}
                onClick={async () => {
                  sendSync({
                    type: 'host_action',
                    action: 'leave_as_host',
                    target_peer_id: handoverTarget,
                  });
                  setHostLeaveModal(false);
                  if (screenStream) await stopScreenShare();
                  setLeftCall(true);
                }}
              >
                Hand over & leave
              </button>
              <button
                type="button"
                className="btnp sm red"
                onClick={() => {
                  sendSync({ type: 'host_action', action: 'end_meeting' });
                  setHostLeaveModal(false);
                }}
              >
                End for everyone
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Status Overlays: Waiting Room / Removed / Ended / Left */}
      {(joinStatus === 'waiting' ||
        joinStatus === 'denied' ||
        joinStatus === 'removed' ||
        joinStatus === 'ended' ||
        leftCall) && (
        <div className="end">
          <div className="glass">
            {joinStatus === 'waiting' && !leftCall && (
              <>
                <h1>Waiting room</h1>
                <p>The host will admit you into {roomId} shortly.</p>
                <div className="row">
                  <button type="button" className="btnp" onClick={() => navigate('/')}>
                    Back to lobby
                  </button>
                </div>
              </>
            )}
            {(joinStatus === 'denied' || joinStatus === 'removed') && (
              <>
                <h1>{joinStatus === 'denied' ? 'Entry denied' : 'Removed from meeting'}</h1>
                <p>The host did not allow entry or removed you from this room.</p>
                <div className="row">
                  <button type="button" className="btnp" onClick={() => navigate('/')}>
                    Back to lobby
                  </button>
                </div>
              </>
            )}
            {joinStatus === 'ended' && (
              <>
                <h1>Meeting ended</h1>
                <p>The host has ended this meeting for everyone.</p>
                <div className="row">
                  <button type="button" className="btnp" onClick={() => navigate('/')}>
                    Back to lobby
                  </button>
                </div>
              </>
            )}
            {leftCall && joinStatus === 'joined' && (
              <>
                <h1>You left the meeting</h1>
                <p>The others may still be talking.</p>
                <div className="row">
                  <button type="button" className="btnp" onClick={() => setLeftCall(false)}>
                    Rejoin
                  </button>
                  <button type="button" className="btnp" onClick={() => navigate('/')}>
                    Back to lobby
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <OrbiMascot
        ctx="meeting"
        visibleOverride={orbiVisible}
        onVisibilityChange={setOrbiVisible}
        forceOpen={orbiForceOpen}
        onCloseForce={() => setOrbiForceOpen(false)}
      />
    </div>
  );
}
