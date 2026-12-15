// VoxBabel — Orbit Spatial Lobby
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { createMeeting, joinMeeting } from '../../api/rest';
import { useMeetingStore } from '../../stores/meetingStore';
import OrbiMascot from '../OrbiMascot/index.jsx';

// Testing lock: English + Urdu only.
const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'ur', label: 'Urdu (اردو)' },
];

function gen9Code() {
  let s = '';
  for (let i = 0; i < 9; i++) s += Math.floor(Math.random() * 10);
  return s.replace(/(\d{3})(?=\d)/g, '$1-');
}

function formatCodeInput(val) {
  const clean = val.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (/^\d+$/.test(clean) && clean.length > 6) {
    return clean.slice(0, 9).replace(/(\d{3})(?=\d)/g, '$1-');
  }
  return clean.slice(0, 11);
}

export default function Lobby() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { setUserSession, myLanguage, setLanguage } = useMeetingStore();

  const [mode, setMode] = useState('join'); // join | new
  const [name, setName] = useState('');
  const [joinCode, setJoinCode] = useState(() => searchParams.get('code') || '');
  const [newCode, setNewCode] = useState(() => gen9Code());
  const [title, setTitle] = useState('');
  const [agenda, setAgenda] = useState('');
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [statusMsg, setStatusMsg] = useState({ text: '', ok: false });

  // Camera & Mic Test
  const [showAvTest, setShowAvTest] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [avError, setAvError] = useState('');
  const testVideoRef = useRef(null);
  const testStreamRef = useRef(null);

  useEffect(() => {
    if (!showAvTest) {
      if (testStreamRef.current) {
        testStreamRef.current.getTracks().forEach((t) => t.stop());
        testStreamRef.current = null;
      }
      setMicLevel(0);
      return;
    }

    let cancelled = false;
    let ctx = null;
    let timer = null;

    async function startTest() {
      setAvError('');
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        testStreamRef.current = stream;
        if (testVideoRef.current) {
          testVideoRef.current.srcObject = stream;
        }
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        ctx = new AudioCtx();
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);
        timer = setInterval(() => {
          analyser.getByteFrequencyData(buf);
          const avg = buf.reduce((a, b) => a + b, 0) / buf.length;
          setMicLevel(Math.min(100, Math.round(avg * 1.8)));
        }, 80);
      } catch (err) {
        setAvError(err?.message || 'Camera or microphone access denied.');
      }
    }

    startTest();

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      if (ctx) ctx.close().catch(() => {});
      if (testStreamRef.current) {
        testStreamRef.current.getTracks().forEach((t) => t.stop());
        testStreamRef.current = null;
      }
    };
  }, [showAvTest]);

  const playSpeakerTest = () => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, ctx.currentTime);
      osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.15);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.45);
      setTimeout(() => ctx.close().catch(() => {}), 550);
    } catch {
      // ignore
    }
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(newCode);
      setStatusMsg({ text: 'Code copied to clipboard.', ok: true });
    } catch {
      setStatusMsg({ text: 'Copy blocked by browser. Select and copy manually.', ok: false });
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setStatusMsg({ text: 'Enter your name.', ok: false });
      return;
    }

    setStatusMsg({ text: '', ok: false });
    setLoading(true);

    try {
      if (mode === 'new') {
        const meeting = await createMeeting(trimmedName, {
          roomCode: newCode,
          title: title.trim() || undefined,
          agenda: agenda.trim() || undefined,
          language: myLanguage,
        });
        const hostParticipant = meeting.participants?.[0];
        setUserSession({
          roomId: meeting.id,
          roomCode: meeting.room_code,
          username: trimmedName,
          participantId: hostParticipant?.id || null,
          language: myLanguage,
          hostToken: meeting.host_token || null,
          role: 'host',
          initialMic: micOn,
          initialCam: camOn,
          joinStatus: 'joined',
        });
        navigate(`/meeting/${meeting.room_code}`);
      } else {
        const cleanedCode = joinCode.trim().toUpperCase();
        if (!cleanedCode) {
          setStatusMsg({ text: 'Enter a meeting code.', ok: false });
          setLoading(false);
          return;
        }
        const participant = await joinMeeting(
          cleanedCode,
          trimmedName,
          myLanguage,
          passcode.trim() || null,
        );
        setUserSession({
          roomId: participant.meeting_id,
          roomCode: cleanedCode,
          username: trimmedName,
          participantId: participant.id,
          language: myLanguage,
          hostToken: null,
          role: participant.role || 'member',
          initialMic: micOn,
          initialCam: camOn,
          joinStatus: participant.status || 'joined',
        });
        navigate(`/meeting/${cleanedCode}`);
      }
    } catch (err) {
      let msg = err?.message || 'Failed to enter meeting.';
      if (/not found|404/i.test(msg)) {
        msg = 'This meeting has not started yet. Ask the host to create it, then tap Join again.';
      }
      if (msg.toLowerCase().includes('passcode')) {
        setShowPasscode(true);
      }
      setStatusMsg({ text: msg, ok: false });
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <div className="scene">
        <div className="blob b1" />
        <div className="blob b2" />
        <div className="blob b3" />
        <div className="grain" />
      </div>

      <main className="lobby">
        <form className="glass card" onSubmit={handleSubmit}>
          <div>
            <h1>VoxBabel</h1>
            <p className="dim">Join with a code or start a multilingual meeting.</p>
          </div>

          <div className="glass seg" role="group" aria-label="Join or create">
            <button
              type="button"
              aria-pressed={mode === 'join'}
              onClick={() => {
                setMode('join');
                setStatusMsg({ text: '', ok: false });
              }}
            >
              Join
            </button>
            <button
              type="button"
              aria-pressed={mode === 'new'}
              onClick={() => {
                setMode('new');
                setStatusMsg({ text: '', ok: false });
              }}
            >
              New meeting
            </button>
          </div>

          <label>
            Your name
            <input
              className="fld"
              type="text"
              maxLength={24}
              placeholder="Name shown to others"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
            />
          </label>

          {mode === 'join' ? (
            <>
              <label>
                Meeting code
                <input
                  className="fld code-inp"
                  type="text"
                  placeholder="000-000-000"
                  value={joinCode}
                  onChange={(e) => {
                    setJoinCode(formatCodeInput(e.target.value));
                    setStatusMsg({ text: '', ok: false });
                  }}
                  autoComplete="off"
                />
              </label>

              {(showPasscode || passcode) && (
                <label>
                  Passcode
                  <input
                    className="fld"
                    type="text"
                    placeholder="6-digit room passcode"
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                  />
                </label>
              )}
            </>
          ) : (
            <div>
              <div className="dim" style={{ fontSize: 13, marginBottom: 6 }}>
                You’ll be the host. Share this code to invite people
              </div>
              <div className="codebox">
                <span className="codebox-val" style={{ whiteSpace: 'nowrap' }}>{newCode}</span>
                <button
                  type="button"
                  className="chip"
                  aria-label="Show QR code to join"
                  onClick={() => setShowQr((v) => !v)}
                  style={{ minHeight: 40, padding: '8px 14px' }}
                >
                  ▦ QR
                </button>
              </div>
              {showQr && (
                <div style={{ textAlign: 'center', marginTop: 10 }}>
                  <img
                    alt={`QR code to join meeting ${newCode}`}
                    width={170}
                    height={170}
                    style={{ borderRadius: 12, background: '#fff', padding: 6 }}
                    src={`https://api.qrserver.com/v1/create-qr-code/?size=170x170&data=${encodeURIComponent(`${window.location.origin}/?code=${newCode}`)}`}
                  />
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, marginTop: 8 }}>
                    <span style={{ fontSize: 20, fontWeight: 600, letterSpacing: '0.1em', whiteSpace: 'nowrap' }}>{newCode}</span>
                    <button type="button" className="chip" aria-label="Copy code" title="Copy code" onClick={handleCopyCode} style={{ minWidth: 40, minHeight: 40, fontSize: 16 }}>
                      ⧉
                    </button>
                    <button type="button" className="chip" aria-label="Generate a new code" title="New code" onClick={() => setNewCode(gen9Code())} style={{ minWidth: 40, minHeight: 40, fontSize: 16 }}>
                      ↻
                    </button>
                  </div>
                  <div className="dim" style={{ fontSize: 12, marginTop: 4 }}>
                    Scan to join. Meeting starts when you tap Create meeting below.
                  </div>
                  <button type="button" className="chip" onClick={() => setShowQr(false)} style={{ marginTop: 6, minHeight: 36 }}>
                    Close
                  </button>
                </div>
              )}
              <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
                <input
                  className="fld"
                  placeholder="Meeting title (optional)"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={80}
                />
                <input
                  className="fld"
                  placeholder="Agenda (optional)"
                  value={agenda}
                  onChange={(e) => setAgenda(e.target.value)}
                  maxLength={200}
                />
              </div>
            </div>
          )}

          <label>
            Translate captions & voice to
            <select
              className="fld"
              value={myLanguage}
              onChange={(e) => setLanguage(e.target.value)}
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>

          <div className="opts">
            <label>
              <input type="checkbox" checked={micOn} onChange={(e) => setMicOn(e.target.checked)} />
              Microphone on
            </label>
            <label>
              <input type="checkbox" checked={camOn} onChange={(e) => setCamOn(e.target.checked)} />
              Camera on
            </label>
            <button
              type="button"
              className="chip"
              aria-pressed={showAvTest}
              onClick={() => setShowAvTest((v) => !v)}
            >
              {showAvTest ? 'Hide AV test' : 'Test camera & mic'}
            </button>
          </div>

          {showAvTest && (
            <div className="av-test">
              <div className="av-preview">
                {avError ? (
                  <span className="dim" style={{ fontSize: 13, padding: 12, textAlign: 'center' }}>
                    {avError}
                  </span>
                ) : (
                  <video ref={testVideoRef} autoPlay muted playsInline />
                )}
              </div>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                  <span className="dim">Mic level</span>
                  <button type="button" className="chip" onClick={playSpeakerTest}>
                    Test speaker 🔊
                  </button>
                </div>
                <div className="meter">
                  <i style={{ width: `${micLevel}%` }} />
                </div>
              </div>
            </div>
          )}

          <div className={`err ${statusMsg.ok ? 'ok' : ''}`} role="alert">
            {statusMsg.text}
          </div>

          <button type="submit" className="go" disabled={loading}>
            {loading ? 'Connecting…' : mode === 'join' ? 'Join meeting' : 'Start meeting'}
          </button>
        </form>
      </main>

      <OrbiMascot ctx="lobby" />
    </>
  );
}
