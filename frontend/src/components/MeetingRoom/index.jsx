// VoxBabel — Meeting Room Component
// Real-time video grid, WebRTC mesh communication, live translated captions & controls.

import { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { leaveMeeting } from '../../api/rest';
import { AudioStreamingClient } from '../../audio/capture';
import { globalTTSPlayer } from '../../audio/playback';
import { useMeetingStore } from '../../stores/meetingStore';
import { sendLanguageUpdate } from '../../webrtc/signaling';
import { usePeerConnection } from '../../webrtc/usePeerConnection';
import CaptionOverlay from '../CaptionOverlay/index.jsx';
import LanguagePicker from '../LanguagePicker/index.jsx';
import './MeetingRoom.css';

export default function MeetingRoom() {
  const { roomId } = useParams();
  const navigate = useNavigate();

  const {
    username,
    participantId,
    myLanguage,
    setLanguage,
    captions,
    addCaption,
  } = useMeetingStore();

  const [copied, setCopied] = useState(false);
  const [isTTSEnabled, setIsTTSEnabled] = useState(true);
  const [showTranscriptModal, setShowTranscriptModal] = useState(false);
  const audioStreamerRef = useRef(null);
  const localVideoRef = useRef(null);

  // Generate fallback peer ID if user joined directly via URL
  const activePeerId = useMemo(() => participantId || `peer-${Math.random().toString(36).substring(2, 9)}`, [participantId]);
  const activeUsername = useMemo(() => username || 'Guest', [username]);

  const handleCaptionReceived = useCallback((caption) => {
    if (!caption.audio_only) {
      addCaption(caption);
    }
    // Play synthesized voice translation if provided and from another participant
    if (caption.tts_audio && caption.speaker_name !== activeUsername) {
      globalTTSPlayer.playBase64Audio(caption.tts_audio);
    }
  }, [addCaption, activeUsername]);

  const toggleTTS = useCallback(() => {
    setIsTTSEnabled((prev) => {
      const next = !prev;
      globalTTSPlayer.setEnabled(next);
      return next;
    });
  }, []);

  // Hook managing mesh WebRTC connections
  const {
    localStream,
    remotePeers,
    isAudioMuted,
    isVideoMuted,
    toggleAudio,
    toggleVideo,
    signalingClient,
  } = usePeerConnection({
    roomCode: roomId,
    peerId: activePeerId,
    username: activeUsername,
    language: myLanguage,
    onCaptionReceived: handleCaptionReceived,
  });

  // Attach local camera stream to local video element
  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream, isVideoMuted]);

  // Start microphone chunk streaming to backend
  useEffect(() => {
    if (localStream) {
      const streamer = new AudioStreamingClient({
        roomCode: roomId,
        peerId: activePeerId,
        speakerName: activeUsername,
        onTranscriptReceived: (data) => {
          if (data && data.transcript) {
            addCaption({
              speaker_name: activeUsername,
              original_text: data.transcript,
              translated_text: data.transcript,
              source_lang: myLanguage,
              target_lang: myLanguage,
              timings: data.timings,
            });
          }
        },
      });
      streamer.setMuted(isAudioMuted);
      streamer.start(localStream);
      audioStreamerRef.current = streamer;

      return () => {
        streamer.stop();
      };
    }
  }, [localStream, roomId, activePeerId, activeUsername]);

  // Synchronize audio mute state with streaming client
  useEffect(() => {
    if (audioStreamerRef.current) {
      audioStreamerRef.current.setMuted(isAudioMuted);
    }
  }, [isAudioMuted]);

  const handleLanguageChange = (newLang) => {
    setLanguage(newLang);
    if (signalingClient) {
      sendLanguageUpdate(signalingClient, newLang);
    }
  };

  const handleCopyCode = () => {
    if (roomId) {
      navigator.clipboard.writeText(roomId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleExportTxt = () => {
    if (!captions || captions.length === 0) return;
    const content = captions
      .map(
        (c) =>
          `[${c.speaker_name}] (${c.source_lang} -> ${c.target_lang}): ${c.translated_text || c.original_text}`
      )
      .join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `VoxBabel_Transcript_${roomId || 'room'}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleLeave = async () => {
    audioStreamerRef.current?.stop();
    try {
      await leaveMeeting(roomId, participantId, activeUsername);
    } catch {
      // Ignore leave errors
    }
    navigate('/');
  };

  // Determine grid layout class based on total participant count
  const remotePeerList = Object.entries(remotePeers);
  const totalCount = 1 + remotePeerList.length;
  const gridClass = `grid-${Math.min(totalCount, 6)}`;

  return (
    <div className="meeting-container">
      {/* Top Header */}
      <header className="meeting-header">
        <div className="meeting-header-left">
          <span className="meeting-logo">VoxBabel</span>
          <div className="room-badge" onClick={handleCopyCode} title="Click to copy room code">
            <span>Room: <strong>{roomId}</strong></span>
            <span className="copy-hint">{copied ? '✓ Copied' : '📋'}</span>
          </div>
        </div>

        <div className="meeting-header-right">
          <button
            type="button"
            className="transcript-btn"
            onClick={() => setShowTranscriptModal(true)}
            title="View Meeting Transcripts"
          >
            📜 Transcript
          </button>
          <span className="participant-count-pill">{totalCount} online</span>
          <LanguagePicker currentLanguage={myLanguage} onChange={handleLanguageChange} />
        </div>
      </header>

      {/* Main Video Grid Stage */}
      <main className="meeting-stage">
        <div className={`video-grid ${gridClass}`}>
          {/* Local User Card */}
          <div className="video-card">
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              disablePictureInPicture
              className={`video-stream ${(!localStream || isVideoMuted) ? 'video-hidden' : ''}`}
            />
            {(!localStream || isVideoMuted) && (
              <div className="video-placeholder">
                <div className="avatar-circle">{activeUsername.charAt(0).toUpperCase()}</div>
                <span>{activeUsername} (Camera Off)</span>
              </div>
            )}
            <div className="video-overlay-tag">
              <span>{activeUsername} (You)</span>
              {isAudioMuted && <span>🔇</span>}
            </div>
          </div>

          {/* Remote Peer Cards */}
          {remotePeerList.map(([peerIdKey, peerData]) => (
            <RemoteVideoCard key={peerIdKey} peerData={peerData} />
          ))}
        </div>

        {/* Live Translated Caption Overlay */}
        <CaptionOverlay captions={captions} />
      </main>

      {/* Bottom Controls Bar */}
      <footer className="meeting-controls-bar">
        <button
          type="button"
          className={`control-btn ${isAudioMuted ? 'active-muted' : ''}`}
          onClick={toggleAudio}
          title={isAudioMuted ? 'Unmute Microphone' : 'Mute Microphone'}
        >
          {isAudioMuted ? '🔇' : '🎤'}
        </button>

        <button
          type="button"
          className={`control-btn ${isVideoMuted ? 'active-muted' : ''}`}
          onClick={toggleVideo}
          title={isVideoMuted ? 'Turn Camera On' : 'Turn Camera Off'}
        >
          {isVideoMuted ? '🚫' : '📷'}
        </button>

        <button
          type="button"
          className={`control-btn ${!isTTSEnabled ? 'active-muted' : ''}`}
          onClick={toggleTTS}
          title={isTTSEnabled ? 'Mute Translated Voice Audio' : 'Enable Translated Voice Audio'}
        >
          {isTTSEnabled ? '🔊' : '🔈'}
        </button>

        <button
          type="button"
          className="control-btn control-btn-leave"
          onClick={handleLeave}
        >
          Leave Call
        </button>
      </footer>

      {/* Post-meeting / Live Transcript Modal */}
      {showTranscriptModal && (
        <div className="transcript-modal-overlay" onClick={() => setShowTranscriptModal(false)}>
          <div className="transcript-modal" onClick={(e) => e.stopPropagation()}>
            <div className="transcript-modal-header">
              <span className="transcript-modal-title">Meeting Transcript — Room {roomId}</span>
              <button
                type="button"
                className="close-modal-btn"
                onClick={() => setShowTranscriptModal(false)}
              >
                ✕ Close
              </button>
            </div>
            <div className="transcript-modal-body">
              {captions.length === 0 ? (
                <p style={{ color: 'var(--color-text-dim)', textAlign: 'center', padding: '2rem 0' }}>
                  No spoken transcripts recorded yet in this room.
                </p>
              ) : (
                captions.map((c, i) => (
                  <div key={i} className="transcript-log-item">
                    <span className="transcript-log-speaker">
                      {c.speaker_name} ({c.source_lang?.toUpperCase()} &rarr; {c.target_lang?.toUpperCase()})
                    </span>
                    <span>{c.translated_text || c.original_text}</span>
                  </div>
                ))
              )}
            </div>
            <div className="transcript-modal-footer">
              <button
                type="button"
                className="export-btn"
                onClick={handleExportTxt}
                disabled={captions.length === 0}
              >
                💾 Export TXT
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Sub-component for remote participant video stream
function RemoteVideoCard({ peerData }) {
  const videoRef = useRef(null);

  useEffect(() => {
    if (videoRef.current && peerData.stream) {
      videoRef.current.srcObject = peerData.stream;
    }
  }, [peerData.stream]);

  return (
    <div className="video-card">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        disablePictureInPicture
        className="video-stream"
      />
      <div className="video-overlay-tag">
        <span>{peerData.username}</span>
      </div>
    </div>
  );
}
