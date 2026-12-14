// VoxBabel — Orbit Host Controls Page (wired to real backend WS & REST)
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  exportAttendanceCsv,
  exportPollResults,
  exportTranscriptTxt,
  getHostState,
} from '../../api/rest';
import { createSignalingSocket } from '../../api/ws-client';
import { useMeetingStore } from '../../stores/meetingStore';

const TABS = [
  ['people', 'Participants'],
  ['sec', 'Security'],
  ['perm', 'Permissions'],
  ['rec', 'Recording & Captions'],
  ['tools', 'Breakouts & Polls'],
  ['logs', 'Attendance & Log'],
];

const SPOKEN_LANGS = [
  { code: 'auto', label: 'Auto-detect' },
  { code: 'en', label: 'English' },
  { code: 'ur', label: 'Urdu' },
  { code: 'zh', label: 'Chinese' },
  { code: 'ar', label: 'Arabic' },
  { code: 'es', label: 'Spanish' },
  { code: 'ko', label: 'Korean' },
  { code: 'ja', label: 'Japanese' },
];

function initials(name) {
  return (name || 'U')
    .split(' ')
    .map((s) => s[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

export default function HostControls() {
  const { roomId } = useParams();
  const navigate = useNavigate();

  const {
    username,
    participantId,
    myLanguage,
    hostToken,
    roomSettings,
    peers,
    waiting,
    poll,
    breakoutRooms,
    breakoutsOpen,
    recording,
    requests,
    actionLog,
    attendance,
    applyRoomState,
    setRoomSettings,
    setPoll,
    setRecording,
    setBreakouts,
    setRequests,
    upsertPeer,
    removePeer,
  } = useMeetingStore();

  const [tab, setTab] = useState('people');
  const [toast, setToast] = useState('');
  const [clockSec, setClockSec] = useState(0);
  const [nRooms, setNRooms] = useState(2);
  const [breakoutMin, setBreakoutMin] = useState(15);
  const [broadcastMsg, setBroadcastMsg] = useState('');
  const [pollQ, setPollQ] = useState('');
  const [pollOpts, setPollOpts] = useState('');
  const [pollAnon, setPollAnon] = useState(false);
  const [glossaryDraft, setGlossaryDraft] = useState('');
  const [endModal, setEndModal] = useState(false);
  const [handoverTarget, setHandoverTarget] = useState('');
  const [endedMsg, setEndedMsg] = useState('');
  const [authError, setAuthError] = useState('');

  const wsRef = useRef(null);
  const activePeerId = useMemo(
    () => (participantId ? `${participantId}-hostctl` : `host-${Math.random().toString(36).slice(2, 8)}`),
    [participantId],
  );

  const showToast = useCallback((m) => {
    setToast(m);
    setTimeout(() => setToast((cur) => (cur === m ? '' : cur)), 2500);
  }, []);

  const refreshHostState = useCallback(async () => {
    if (!hostToken) {
      setAuthError('Host authorization token missing. Only the meeting host can access Host Controls.');
      return;
    }
    try {
      const snap = await getHostState(roomId, hostToken);
      applyRoomState(snap);
      if (snap?.settings?.glossary) {
        setGlossaryDraft(snap.settings.glossary.join(', '));
      }
      setAuthError('');
    } catch (err) {
      setAuthError(err?.message || 'Unable to load host state.');
    }
  }, [roomId, hostToken, applyRoomState]);

  useEffect(() => {
    refreshHostState();
    if (!hostToken) return;

    const ws = createSignalingSocket({
      roomCode: roomId,
      peerId: activePeerId,
      username: username || 'Host',
      language: myLanguage || 'en',
      hostToken,
      onMessage: (msg) => {
        if (msg.type === 'room_state') applyRoomState(msg.state);
        else if (msg.type === 'peer_joined' && msg.peer) upsertPeer(msg.peer);
        else if (msg.type === 'peer_updated' && msg.peer) upsertPeer(msg.peer);
        else if (msg.type === 'peer_left') removePeer(msg.peer_id);
        else if (msg.type === 'settings_updated') setRoomSettings(msg.settings);
        else if (msg.type === 'poll_update') setPoll(msg.poll);
        else if (msg.type === 'recording_updated') setRecording(msg.recording);
        else if (msg.type === 'breakout_updated') setBreakouts(msg);
        else if (msg.type === 'host_request') setRequests(msg.requests || []);
        else if (msg.type === 'error' && msg.detail) showToast(msg.detail);
      },
    });
    wsRef.current = ws;

    const t = setInterval(() => setClockSec((s) => s + 1), 1000);
    return () => {
      clearInterval(t);
      ws.close();
    };
  }, [
    roomId,
    hostToken,
    activePeerId,
    username,
    myLanguage,
    refreshHostState,
    applyRoomState,
    upsertPeer,
    removePeer,
    setRoomSettings,
    setPoll,
    setRecording,
    setBreakouts,
    setRequests,
    showToast,
  ]);

  const sendHostAction = (action, extra = {}) => {
    wsRef.current?.send({ type: 'host_action', action, ...extra });
    setTimeout(refreshHostState, 250);
  };

  const updateSetting = (patch) => {
    sendHostAction('update_settings', { settings: patch });
    setRoomSettings({ ...(roomSettings || {}), ...patch });
  };

  const handleCopyInvite = async () => {
    const link = `${window.location.origin}/?code=${encodeURIComponent(roomId)}`;
    try {
      await navigator.clipboard.writeText(link);
      showToast('Invite link copied.');
    } catch {
      showToast(`Code: ${roomId}`);
    }
  };

  const handleDownloadAttendance = async () => {
    try {
      const csv = await exportAttendanceCsv(roomId, hostToken);
      const blob = new Blob([csv], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `attendance-${roomId}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      showToast(err?.message || 'Failed to export CSV.');
    }
  };

  const handleDownloadTranscript = async () => {
    try {
      const txt = await exportTranscriptTxt(roomId);
      const blob = new Blob([txt], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `transcript-${roomId}.txt`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      showToast('No transcript available yet.');
    }
  };

  const handleExportPoll = async () => {
    try {
      const data = await exportPollResults(roomId, hostToken);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `poll-${roomId}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      showToast('No poll data to export.');
    }
  };

  const s = roomSettings || {};
  const clockStr = `${String(Math.floor(clockSec / 60)).padStart(2, '0')}:${String(clockSec % 60).padStart(2, '0')}`;
  const others = peers.filter((p) => p.peer_id !== activePeerId);

  if (authError) {
    return (
      <>
        <div className="scene">
          <div className="blob b1" />
          <div className="blob b2" />
        </div>
        <div className="end">
          <div className="glass">
            <h1>Host Access Required</h1>
            <p>{authError}</p>
            <div className="row">
              <button type="button" className="btnp" onClick={() => navigate(`/meeting/${roomId}`)}>
                Back to meeting
              </button>
              <button type="button" className="btnp" onClick={() => navigate('/')}>
                Back to lobby
              </button>
            </div>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="scene">
        <div className="blob b1" />
        <div className="blob b2" />
      </div>

      <div className="wrap">
        <header className="top">
          <div className="grp">
            <div className="glass pill">
              <b>VoxBabel</b>
              <span className="dim">Host controls</span>
              <span className="hb">Host</span>
            </div>
            <div className="glass pill">
              <span className="dim">Code</span>
              <b>{roomId}</b>
              <span className="dim">{clockStr}</span>
            </div>
            {recording?.status === 'on' && (
              <div className="glass pill badge">
                <span className="dot" />
                <b>Recording</b>
              </div>
            )}
          </div>

          <div className="grp">
            <button
              type="button"
              className="btnp glass"
              onClick={() => navigate(`/meeting/${roomId}`)}
            >
              Back to meeting
            </button>
            <button type="button" className="btnp red" onClick={() => setEndModal(true)}>
              End or leave
            </button>
          </div>
        </header>

        <nav className="glass tabs" role="tablist" aria-label="Host control sections">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
            >
              {label}
              {id === 'people' ? ` (${peers.length})` : ''}
            </button>
          ))}
        </nav>

        {/* TAB 1: PARTICIPANTS */}
        {tab === 'people' && (
          <>
            {waiting.length > 0 && (
              <section className="glass hcard">
                <h2>Waiting room ({waiting.length})</h2>
                <p>These people are waiting for you to admit them.</p>
                <div className="tools">
                  <button
                    type="button"
                    className="btnp sm"
                    onClick={() => {
                      sendHostAction('admit_all');
                      showToast('Everyone admitted.');
                    }}
                  >
                    Admit all
                  </button>
                </div>
                {waiting.map((w) => (
                  <div key={w.peer_id} className="soft prow">
                    <span className="av" style={{ background: 'rgba(255,255,255,0.14)' }}>
                      {initials(w.username)}
                    </span>
                    <div>
                      <b>{w.username}</b>
                      <div className="tags">
                        <span className="ptag">{w.language?.toUpperCase()}</span>
                      </div>
                    </div>
                    <div className="acts">
                      <button
                        type="button"
                        className="ib"
                        title="Admit"
                        onClick={() => sendHostAction('admit', { target_peer_id: w.peer_id })}
                      >
                        ✓
                      </button>
                      <button
                        type="button"
                        className="ib danger"
                        title="Deny"
                        onClick={() => sendHostAction('deny', { target_peer_id: w.peer_id })}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                ))}
              </section>
            )}

            {requests.length > 0 && (
              <section className="glass hcard">
                <h2>Requests queue ({requests.length})</h2>
                <p>Recent unmute and raise-hand requests.</p>
                {requests.slice(0, 5).map((r) => (
                  <div key={r.id} className="soft prow">
                    <span className="av" style={{ background: 'rgba(110,168,255,0.3)' }}>
                      {r.type === 'hand' ? '✋' : '🎙'}
                    </span>
                    <div>
                      <b>{r.username}</b>
                      <small className="dim" style={{ display: 'block' }}>
                        {r.type === 'hand' ? 'Raised hand' : 'Requested to unmute'}
                      </small>
                    </div>
                    <div className="acts">
                      {r.type === 'unmute' && (
                        <button
                          type="button"
                          className="btnp sm"
                          onClick={() =>
                            sendHostAction('ask_unmute', { target_peer_id: r.peer_id })
                          }
                        >
                          Allow
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </section>
            )}

            <section className="glass hcard">
              <h2>Participants</h2>
              <p>Mute, spotlight, promote to co-host, block chat, or remove anyone.</p>
              <div className="tools">
                <button
                  type="button"
                  className="btnp sm"
                  onClick={() => {
                    sendHostAction('mute_all');
                    showToast('Everyone else muted.');
                  }}
                >
                  Mute all
                </button>
                <button
                  type="button"
                  className="btnp sm"
                  onClick={() => {
                    sendHostAction('lower_hands');
                    showToast('Hands lowered.');
                  }}
                >
                  Lower hands
                </button>
                <button type="button" className="btnp sm" onClick={handleCopyInvite}>
                  Copy invite link
                </button>
              </div>

              {peers.map((p) => (
                <div key={p.peer_id} className="soft prow">
                  <span
                    className="av"
                    style={{
                      background: p.bg ? `linear-gradient(145deg,${p.bg})` : '#4a5576',
                    }}
                  >
                    {initials(p.username)}
                  </span>
                  <div>
                    <b>
                      {p.username}
                      {p.peer_id === activePeerId ? ' (you)' : ''}
                    </b>
                    <div className="tags">
                      {p.role === 'host' && <span className="ptag h">Host</span>}
                      {p.role === 'cohost' && <span className="ptag h">Co-host</span>}
                      {p.share && <span className="ptag">Sharing screen</span>}
                      {p.hand && <span className="ptag">✋ Hand raised</span>}
                      {p.spotlight && <span className="ptag">Spotlight</span>}
                      {p.chat_blocked && <span className="ptag">Chat blocked</span>}
                    </div>
                  </div>
                  <div className="acts">
                    <button
                      type="button"
                      className={`ib ${p.mic ? '' : 'off'}`}
                      title={p.mic ? 'Mute' : 'Ask to unmute'}
                      onClick={() =>
                        sendHostAction(p.mic ? 'mute' : 'ask_unmute', {
                          target_peer_id: p.peer_id,
                        })
                      }
                    >
                      {p.mic ? '🎙' : '🔇'}
                    </button>
                    <button
                      type="button"
                      className={`ib ${p.cam ? '' : 'off'}`}
                      title={p.cam ? 'Stop video' : 'Ask to start video'}
                      onClick={() =>
                        sendHostAction(p.cam ? 'stop_video' : 'ask_video', {
                          target_peer_id: p.peer_id,
                        })
                      }
                    >
                      📹
                    </button>
                    <button
                      type="button"
                      className="ib"
                      aria-pressed={!!p.spotlight}
                      title="Spotlight"
                      onClick={() => sendHostAction('spotlight', { target_peer_id: p.peer_id })}
                    >
                      📌
                    </button>
                    {p.role !== 'host' && (
                      <>
                        <button
                          type="button"
                          className="ib"
                          aria-pressed={p.role === 'cohost'}
                          title="Toggle Co-host"
                          onClick={() =>
                            sendHostAction('set_cohost', { target_peer_id: p.peer_id })
                          }
                        >
                          ★
                        </button>
                        <button
                          type="button"
                          className={`ib ${p.chat_blocked ? 'off' : ''}`}
                          title="Block/Unblock Chat"
                          onClick={() =>
                            sendHostAction('chat_block', { target_peer_id: p.peer_id })
                          }
                        >
                          💬
                        </button>
                        <button
                          type="button"
                          className="ib danger"
                          title="Kick / Remove & Ban"
                          onClick={() => {
                            if (window.confirm(`Remove ${p.username} from the meeting?`)) {
                              sendHostAction('remove', { target_peer_id: p.peer_id, ban: true });
                            }
                          }}
                        >
                          ✕
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </section>
          </>
        )}

        {/* TAB 2: SECURITY */}
        {tab === 'sec' && (
          <>
            <section className="glass hcard">
              <h2>Meeting Info & Invite</h2>
              <p>Share the invite link or edit the meeting title and agenda.</p>
              <div className="codebox">
                <b className="codebox-val">{roomId}</b>
                <button type="button" className="btnp sm" onClick={handleCopyInvite}>
                  Copy Invite Link
                </button>
              </div>
              <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
                <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
                  <span className="dim">Meeting title</span>
                  <input
                    className="fld"
                    placeholder="Meeting title"
                    value={s.title || ''}
                    onChange={(e) => updateSetting({ title: e.target.value })}
                  />
                </label>
                <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
                  <span className="dim">Meeting agenda</span>
                  <textarea
                    className="fld"
                    placeholder="Meeting agenda"
                    value={s.agenda || ''}
                    onChange={(e) => updateSetting({ agenda: e.target.value })}
                  />
                </label>
              </div>
            </section>

            <section className="glass hcard">
              <h2>Access & Security</h2>
              <p>Server-enforced access rules for joining this room.</p>
              {[
                ['locked', 'Lock meeting', 'No one new can join once locked'],
                ['waiting_room', 'Waiting room', 'You admit each person before they enter'],
                ['require_passcode', 'Require passcode', 'People need the 6-digit passcode to join'],
                ['allow_early_join', 'Let people join before host', 'Otherwise they wait until you arrive'],
              ].map(([k, titleText, desc]) => (
                <div key={k} className="srow">
                  <div>
                    <b>{titleText}</b>
                    <small>{desc}</small>
                  </div>
                  <button
                    type="button"
                    className="tg"
                    role="switch"
                    aria-checked={!!s[k]}
                    onClick={() => updateSetting({ [k]: !s[k] })}
                  >
                    <i />
                  </button>
                </div>
              ))}

              {s.require_passcode && (
                <div className="srow">
                  <div>
                    <b>Passcode</b>
                    <small>Share only with trusted participants</small>
                  </div>
                  <div className="acts">
                    <b style={{ letterSpacing: '0.14em', fontSize: 18 }}>{s.passcode}</b>
                    <button
                      type="button"
                      className="btnp sm"
                      onClick={() => sendHostAction('regen_passcode')}
                    >
                      New passcode
                    </button>
                  </div>
                </div>
              )}

              <div className="srow">
                <div>
                  <b>Max participants</b>
                  <small>Limit room capacity</small>
                </div>
                <select
                  className="fld"
                  style={{ width: 'auto' }}
                  value={s.max_participants || 6}
                  onChange={(e) => updateSetting({ max_participants: +e.target.value })}
                >
                  {[6, 12, 24].map((n) => (
                    <option key={n} value={n}>
                      {n} participants
                    </option>
                  ))}
                </select>
              </div>
            </section>
          </>
        )}

        {/* TAB 3: PERMISSIONS */}
        {tab === 'perm' && (
          <section className="glass hcard">
            <h2>What participants can do</h2>
            <p>Verified on the server for everyone except host and co-hosts.</p>
            <div className="srow">
              <div>
                <b>Who can share their screen</b>
              </div>
              <select
                className="fld"
                style={{ width: 'auto' }}
                value={s.who_can_share || 'everyone'}
                onChange={(e) => updateSetting({ who_can_share: e.target.value })}
              >
                <option value="host_only">Host only</option>
                <option value="host_cohost">Host and co-hosts</option>
                <option value="everyone">Everyone</option>
              </select>
            </div>

            <div className="srow">
              <div>
                <b>Screens shared at once</b>
                <small>Up to four screens in the Screens view</small>
              </div>
              <div className="seg2">
                {[1, 2, 3, 4].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={(s.max_screens || 4) === n}
                    onClick={() => updateSetting({ max_screens: n })}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            <div className="srow">
              <div>
                <b>Who can chat</b>
              </div>
              <select
                className="fld"
                style={{ width: 'auto' }}
                value={s.who_can_chat || 'everyone'}
                onChange={(e) => updateSetting({ who_can_chat: e.target.value })}
              >
                <option value="everyone">Everyone</option>
                <option value="host_cohost">Host and co-hosts</option>
                <option value="no_one">No one</option>
              </select>
            </div>

            {[
              ['allow_dm', 'Private messages', 'People can message each other directly'],
              ['allow_unmute_self', 'People can unmute themselves', 'Off means they must request to unmute'],
              ['allow_video', 'People can start their video', 'Allow participants to turn on camera'],
              ['allow_rename', 'People can rename themselves', 'Allow display name changes'],
              ['allow_react', 'Reactions and raise hand', 'Allow emojis and raising hand'],
              ['mute_on_enter', 'Mute participants upon entry', 'New joiners enter muted'],
            ].map(([k, titleText, desc]) => (
              <div key={k} className="srow">
                <div>
                  <b>{titleText}</b>
                  <small>{desc}</small>
                </div>
                <button
                  type="button"
                  className="tg"
                  role="switch"
                  aria-checked={!!s[k]}
                  onClick={() => updateSetting({ [k]: !s[k] })}
                >
                  <i />
                </button>
              </div>
            ))}
          </section>
        )}

        {/* TAB 4: RECORDING & CAPTIONS */}
        {tab === 'rec' && (
          <>
            <section className="glass hcard">
              <h2>Recording</h2>
              <p>Everyone sees a live notice when recording starts.</p>
              <div className="grp" style={{ marginBottom: 12 }}>
                <span className="dim">
                  Status: <b style={{ color: '#fff' }}>{recording?.status || 'idle'}</b>
                </span>
                <span style={{ flex: 1 }} />
                {recording?.status === 'idle' ? (
                  <button
                    type="button"
                    className="btnp"
                    onClick={() => sendHostAction('recording', { state: 'start' })}
                  >
                    Start recording
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btnp"
                      onClick={() =>
                        sendHostAction('recording', {
                          state: recording.status === 'on' ? 'pause' : 'resume',
                        })
                      }
                    >
                      {recording.status === 'on' ? 'Pause' : 'Resume'}
                    </button>
                    <button
                      type="button"
                      className="btnp red"
                      onClick={() => sendHostAction('recording', { state: 'stop' })}
                    >
                      Stop & save
                    </button>
                  </>
                )}
              </div>

              {recording?.saved?.length > 0 && (
                <div style={{ marginTop: 10 }}>
                  <b style={{ fontSize: 14 }}>Saved recordings</b>
                  {recording.saved.map((recItem) => (
                    <div key={recItem.id} className="soft prow">
                      <span>🎬</span>
                      <div>
                        <b>Recording {recItem.id}</b>
                        <small className="dim" style={{ display: 'block' }}>
                          {recItem.duration_sec}s · Started by {recItem.started_by}
                        </small>
                      </div>
                      <button type="button" className="btnp sm" onClick={handleDownloadTranscript}>
                        Transcript
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="glass hcard">
              <h2>Captions, Translation & Glossary</h2>
              <p>Configure Whisper STT, translation, custom terms, and export transcripts.</p>
              <div className="srow">
                <div>
                  <b>Live captions</b>
                  <small>On for everyone by default</small>
                </div>
                <button
                  type="button"
                  className="tg"
                  role="switch"
                  aria-checked={s.captions_enabled !== false}
                  onClick={() => updateSetting({ captions_enabled: s.captions_enabled === false })}
                >
                  <i />
                </button>
              </div>
              <div className="srow">
                <div>
                  <b>Spoken language</b>
                  <small>Auto-detect lets everyone speak any language</small>
                </div>
                <select
                  className="fld"
                  style={{ width: 'auto' }}
                  value={s.spoken_language || 'auto'}
                  onChange={(e) => updateSetting({ spoken_language: e.target.value })}
                >
                  {SPOKEN_LANGS.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="srow">
                <div>
                  <b>Translate captions</b>
                  <small>Show translated text in each listener’s chosen language</small>
                </div>
                <button
                  type="button"
                  className="tg"
                  role="switch"
                  aria-checked={s.translate_captions !== false}
                  onClick={() => updateSetting({ translate_captions: s.translate_captions === false })}
                >
                  <i />
                </button>
              </div>
              <div style={{ marginTop: 12, display: 'grid', gap: 8 }}>
                <b style={{ fontSize: 14 }}>Custom Glossary (comma-separated words for Whisper)</b>
                <input
                  className="fld"
                  placeholder="e.g. VoxBabel, FastAPI, WebRTC, Kubernetes"
                  value={glossaryDraft}
                  onChange={(e) => setGlossaryDraft(e.target.value)}
                />
                <div className="tools">
                  <button
                    type="button"
                    className="btnp sm"
                    onClick={() => {
                      const words = glossaryDraft
                        .split(',')
                        .map((w) => w.trim())
                        .filter(Boolean);
                      updateSetting({ glossary: words });
                      showToast('Glossary saved.');
                    }}
                  >
                    Save glossary
                  </button>
                  <button type="button" className="btnp sm" onClick={handleDownloadTranscript}>
                    Export Transcript (.txt)
                  </button>
                </div>
              </div>
            </section>
          </>
        )}

        {/* TAB 5: BREAKOUTS & POLLS */}
        {tab === 'tools' && (
          <>
            <section className="glass hcard">
              <h2>Breakout rooms</h2>
              <p>Split participants into smaller rooms with a countdown and broadcast.</p>
              <div className="grp">
                <div className="seg2">
                  {[2, 3, 4, 5, 6].map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={nRooms === n}
                      onClick={() => setNRooms(n)}
                    >
                      {n}
                    </button>
                  ))}
                </div>
                <select
                  className="fld"
                  style={{ width: 'auto' }}
                  value={breakoutMin}
                  onChange={(e) => setBreakoutMin(+e.target.value)}
                >
                  {[5, 10, 15, 30].map((m) => (
                    <option key={m} value={m}>
                      Close after {m} min
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btnp sm"
                  onClick={() => {
                    sendHostAction('breakout_create', { count: nRooms });
                    showToast(`${nRooms} rooms created.`);
                  }}
                >
                  Create & assign
                </button>
                {breakoutRooms.length > 0 && (
                  <button
                    type="button"
                    className={`btnp sm ${breakoutsOpen ? 'red' : ''}`}
                    onClick={() =>
                      sendHostAction(breakoutsOpen ? 'breakout_close' : 'breakout_open', {
                        duration_min: breakoutMin,
                      })
                    }
                  >
                    {breakoutsOpen ? 'Close all rooms' : 'Open all rooms'}
                  </button>
                )}
              </div>

              {breakoutRooms.length > 0 && (
                <>
                  <div className="rooms">
                    {breakoutRooms.map((r) => (
                      <div key={r.id} className="soft room">
                        <b>{r.name}</b>
                        <div className="tags">
                          {r.members.length > 0 ? (
                            r.members.map((m) => (
                              <span key={m.peer_id} className="ptag">
                                {m.username}
                              </span>
                            ))
                          ) : (
                            <span className="dim" style={{ fontSize: 12 }}>
                              Empty
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="grp" style={{ marginTop: 12 }}>
                    <input
                      className="fld"
                      style={{ flex: 1 }}
                      placeholder="Broadcast message to all breakout rooms…"
                      value={broadcastMsg}
                      onChange={(e) => setBroadcastMsg(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btnp sm"
                      onClick={() => {
                        if (!broadcastMsg.trim()) return;
                        sendHostAction('breakout_broadcast', { message: broadcastMsg.trim() });
                        setBroadcastMsg('');
                        showToast('Broadcast sent.');
                      }}
                    >
                      Broadcast
                    </button>
                  </div>
                </>
              )}
            </section>

            <section className="glass hcard">
              <h2>Polls</h2>
              <p>Launch a live poll and export results.</p>
              {(!poll || !poll.active) && (
                <div style={{ display: 'grid', gap: 10 }}>
                  <input
                    className="fld"
                    placeholder="Poll question"
                    value={pollQ}
                    onChange={(e) => setPollQ(e.target.value)}
                  />
                  <textarea
                    className="fld"
                    placeholder="One answer per line (2 to 4)"
                    value={pollOpts}
                    onChange={(e) => setPollOpts(e.target.value)}
                  />
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
                    <input
                      type="checkbox"
                      checked={pollAnon}
                      onChange={(e) => setPollAnon(e.target.checked)}
                    />
                    Anonymous responses
                  </label>
                  <div className="tools">
                    <button
                      type="button"
                      className="btnp sm"
                      onClick={() => {
                        const opts = pollOpts
                          .split('\n')
                          .map((x) => x.trim())
                          .filter(Boolean)
                          .slice(0, 4);
                        if (!pollQ.trim() || opts.length < 2) {
                          showToast('Add a question and at least 2 options.');
                          return;
                        }
                        sendHostAction('poll_launch', {
                          question: pollQ.trim(),
                          options: opts,
                          anonymous: pollAnon,
                        });
                        setPollQ('');
                        setPollOpts('');
                        showToast('Poll launched.');
                      }}
                    >
                      Launch poll
                    </button>
                  </div>
                </div>
              )}

              {poll && (
                <div style={{ marginTop: 14 }}>
                  <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>{poll.question}</h3>
                  {poll.options.map((opt, idx) => {
                    const pct = poll.total_votes
                      ? Math.round((poll.counts[idx] / poll.total_votes) * 100)
                      : 0;
                    return (
                      <div key={idx}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14 }}>
                          <span>{opt}</span>
                          <span className="dim">
                            {poll.counts[idx]} ({pct}%)
                          </span>
                        </div>
                        <div className="bar-prog">
                          <i style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                  <div className="tools">
                    {poll.active && (
                      <button
                        type="button"
                        className="btnp sm red"
                        onClick={() => sendHostAction('poll_end')}
                      >
                        End poll
                      </button>
                    )}
                    <button type="button" className="btnp sm" onClick={handleExportPoll}>
                      Export Poll JSON
                    </button>
                  </div>
                </div>
              )}
            </section>
          </>
        )}

        {/* TAB 6: ATTENDANCE & LOG */}
        {tab === 'logs' && (
          <>
            <section className="glass hcard">
              <h2>Attendance report</h2>
              <p>Track who joined, when, and for how long.</p>
              <div className="tools">
                <button type="button" className="btnp sm" onClick={handleDownloadAttendance}>
                  Export Attendance CSV
                </button>
              </div>
              {attendance.map((a, idx) => (
                <div key={`${a.peer_id}-${idx}`} className="soft prow">
                  <span className="av" style={{ background: '#4a5576' }}>
                    {initials(a.username)}
                  </span>
                  <div>
                    <b>{a.username}</b>
                    <small className="dim" style={{ display: 'block' }}>
                      Role: {a.role} · Joined: {new Date(a.joined_at).toLocaleTimeString()} ·{' '}
                      {a.left_at ? `Duration: ${a.duration_sec}s` : 'Active'}
                    </small>
                  </div>
                </div>
              ))}
            </section>

            <section className="glass hcard">
              <h2>Host action log</h2>
              <p>Audit log of moderation and setting changes.</p>
              {actionLog.length === 0 && <p className="dim">No actions recorded yet.</p>}
              {actionLog.map((log) => (
                <div key={log.id} className="srow">
                  <div>
                    <b>
                      {log.actor} — {log.action}
                    </b>
                    {log.target && <small>{log.target}</small>}
                  </div>
                  <span className="dim" style={{ fontSize: 12 }}>
                    {new Date(log.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </section>
          </>
        )}
      </div>

      {/* End or Handover Modal */}
      {endModal && (
        <div className="modal" role="dialog" aria-modal="true">
          <div className="glass mbox">
            <h2>End or leave meeting?</h2>
            <p>Ending closes the meeting for everyone. Or hand over host control before leaving.</p>
            {others.length > 0 && (
              <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
                Hand over host to:
                <select
                  className="fld"
                  value={handoverTarget}
                  onChange={(e) => setHandoverTarget(e.target.value)}
                >
                  <option value="">Select participant…</option>
                  {others.map((o) => (
                    <option key={o.peer_id} value={o.peer_id}>
                      {o.username}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="mrow">
              <button type="button" className="btnp sm" onClick={() => setEndModal(false)}>
                Cancel
              </button>
              {others.length > 0 && (
                <button
                  type="button"
                  className="btnp sm"
                  disabled={!handoverTarget}
                  onClick={() => {
                    sendHostAction('handover_host', { target_peer_id: handoverTarget });
                    setEndModal(false);
                    setEndedMsg('Host control handed over.');
                  }}
                >
                  Hand over & leave
                </button>
              )}
              <button
                type="button"
                className="btnp sm red"
                onClick={() => {
                  sendHostAction('end_meeting');
                  setEndModal(false);
                  setEndedMsg('Meeting ended for everyone.');
                }}
              >
                End for everyone
              </button>
            </div>
          </div>
        </div>
      )}

      {endedMsg && (
        <div className="end">
          <div className="glass">
            <h1>{endedMsg}</h1>
            <div className="row">
              <button type="button" className="btnp" onClick={() => navigate('/')}>
                Back to lobby
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast glass">{toast}</div>}
    </>
  );
}
