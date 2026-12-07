// VoxBabel — Orbi Assistant Mascot (draggable anywhere with edge-snapping)
import { useCallback, useEffect, useRef, useState } from 'react';

const RULES = [
  [
    /(move|drag|hide|remove|show).*(orbi|you|bot|assistant)/,
    'Hold and drag me anywhere on screen! Drop me near an edge to tuck me in, or press ✕ to hide me.',
  ],
  [
    /^(hi|hello|hey)\b/,
    'Hi! Ask me about joining, starting a meeting, sharing screens, live translation captions, or camera and mic.',
  ],
  [
    /invite|share.*(code|link)/,
    'Copy your meeting code or invite link from the top bar or More menu and send it to participants.',
  ],
  [
    /new|create|start|host/,
    'Switch to "New meeting" in the lobby. A code is generated for you—set your title, language, and press Start meeting.',
  ],
  [
    /join|code/,
    'Enter the meeting code (and passcode if required) and your name, then press Join meeting.',
  ],
  [
    /screen|present/,
    'Press Share in the dock, then open the Screens view. Up to 4 shared screens can be viewed with arrow keys or the side rail.',
  ],
  [
    /caption|subtitle|translat|transcri|language/,
    'Live captions auto-detect spoken language and translate into your selected language. Use CC in the dock or the Original/Translation chips to customize.',
  ],
  [
    /camera|video|webcam|mic|audio|sound/,
    'Use "Test camera & mic" in the lobby to check levels and speaker output, or the arrow next to the mic button in a meeting.',
  ],
  [
    /shortcut|key/,
    'Keyboard shortcuts in a meeting: M (mute/unmute), V (camera), H (raise hand), F (fullscreen in Screens view).',
  ],
];

function getBotReply(q) {
  const lower = q.toLowerCase();
  const hit = RULES.find(([re]) => re.test(lower));
  return hit
    ? hit[1]
    : 'I can help with joining, hosting, screen sharing, live translation captions, and camera/mic troubleshooting.';
}

const W = 84;
const H = 100;
const clamp = (v, a, b) => Math.min(Math.max(v, a), Math.max(a, b));

function loadSavedPos(ctx) {
  try {
    const p = JSON.parse(localStorage.getItem('orbi.pos') || 'null');
    if (p && typeof p.fy === 'number') return p;
  } catch {
    // ignore
  }
  const defaultY =
    ctx === 'meeting'
      ? Math.max(8, window.innerHeight - (window.innerWidth <= 760 ? 220 : 190))
      : Math.max(8, window.innerHeight - H - 24);
  return {
    mode: 'r',
    fx: 1,
    fy: defaultY / Math.max(1, window.innerHeight - H),
  };
}

export default function OrbiMascot({
  ctx = 'lobby',
  visibleOverride,
  onVisibilityChange,
  forceOpen = false,
  onCloseForce,
}) {
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem('orbi.hidden') === '1';
    } catch {
      return false;
    }
  });
  const [open, setOpen] = useState(false);
  const [awake, setAwake] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [posState, setPosState] = useState(() => loadSavedPos(ctx));
  const [coords, setCoords] = useState({ x: 0, y: 0 });
  const [input, setInput] = useState('');
  const [msgs, setMsgs] = useState([
    {
      who: 'bot',
      text: 'Hi, I’m Orbi! Hold and drag me anywhere, or ask about joining, captions, screen sharing, and audio.',
    },
  ]);

  const isOpen = forceOpen || open;
  const isHidden = !forceOpen && (visibleOverride !== undefined ? !visibleOverride : hidden);
  const logRef = useRef(null);
  const dragRef = useRef(null);
  const didDragRef = useRef(false);

  const suggestions =
    ctx === 'meeting'
      ? ['Share my screen', 'Live captions', 'Keyboard shortcuts']
      : ['How do I join?', 'Start a meeting', 'Camera not working'];

  const computeCoords = useCallback((p) => {
    const iw = window.innerWidth;
    const ih = window.innerHeight;
    const y = clamp(p.fy * (ih - H), 8, ih - H - 8);
    const x = p.mode === 'r' ? iw - W : p.mode === 'l' ? 0 : clamp(p.fx * (iw - W), 0, iw - W);
    return { x, y };
  }, []);

  useEffect(() => {
    setCoords(computeCoords(posState));
    const onResize = () => setCoords(computeCoords(posState));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [posState, computeCoords]);

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [msgs, isOpen]);

  const toggleHidden = (nextHidden) => {
    setHidden(nextHidden);
    if (nextHidden) setOpen(false);
    try {
      localStorage.setItem('orbi.hidden', nextHidden ? '1' : '0');
    } catch {
      // ignore
    }
    onVisibilityChange?.(!nextHidden);
  };

  const ask = (text) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setInput('');
    setMsgs((prev) => [...prev, { who: 'me', text: trimmed }]);
    setTimeout(() => {
      setMsgs((prev) => [...prev, { who: 'bot', text: getBotReply(trimmed) }]);
    }, 250);
  };

  const onPointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    didDragRef.current = false;
    dragRef.current = {
      sx: e.clientX,
      sy: e.clientY,
      ox: coords.x,
      oy: coords.y,
      moved: false,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const onPointerMove = (e) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < 6) return;
      d.moved = true;
      didDragRef.current = true;
      setDragging(true);
      setAwake(true);
    }
    const nx = clamp(d.ox + dx, 0, window.innerWidth - W);
    const ny = clamp(d.oy + dy, 8, window.innerHeight - H - 8);
    setCoords({ x: nx, y: ny });
  };

  const onPointerUp = () => {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    setDragging(false);
    if (d.moved) {
      const iw = window.innerWidth;
      const ih = window.innerHeight;
      let mode = 'free';
      let fx = iw > W ? coords.x / (iw - W) : 1;
      if (coords.x > iw - W - 56) {
        mode = 'r';
        fx = 1;
      } else if (coords.x < 56) {
        mode = 'l';
        fx = 0;
      }
      const fy = coords.y / Math.max(1, ih - H);
      const nextPos = { mode, fx, fy };
      setPosState(nextPos);
      try {
        localStorage.setItem('orbi.pos', JSON.stringify(nextPos));
      } catch {
        // ignore
      }
    }
  };

  if (isHidden) {
    return (
      <button
        type="button"
        className="glass orbi-restore"
        aria-label="Show Orbi assistant"
        onClick={() => toggleHidden(false)}
      >
        ✦
      </button>
    );
  }

  const edgeClass =
    dragging || posState.mode === 'free'
      ? 'free'
      : posState.mode === 'l'
      ? 'edge-l'
      : 'edge-r';

  return (
    <>
      <div
        className={`mascot ${edgeClass} ${awake ? 'awake' : ''} ${isOpen ? 'open' : ''} ${
          dragging ? 'dragging' : ''
        }`}
        style={{ left: coords.x, top: coords.y }}
        onPointerEnter={() => setAwake(true)}
        onPointerLeave={() => {
          if (!isOpen && !dragging) setAwake(false);
        }}
      >
        <span className="hint" aria-hidden="true">
          Need help?
        </span>
        <button
          type="button"
          className="orbi-btn"
          aria-label="Ask Orbi assistant. Hold and drag to move."
          aria-expanded={isOpen}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onClick={() => {
            if (didDragRef.current) {
              didDragRef.current = false;
              return;
            }
            setOpen((o) => !o);
          }}
        >
          <svg viewBox="0 0 120 140" aria-hidden="true">
            <defs>
              <linearGradient id="mg" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#fff" stopOpacity=".55" />
                <stop offset="1" stopColor="#9fb4dc" stopOpacity=".22" />
              </linearGradient>
              <radialGradient id="mo">
                <stop offset="0" stopColor="#fff" />
                <stop offset="1" stopColor="#8fc2ff" />
              </radialGradient>
            </defs>
            <line x1="64" y1="34" x2="58" y2="14" stroke="#cfd8ee" strokeWidth="3" strokeLinecap="round" />
            <circle className="orb" cx="57" cy="10" r="6" fill="url(#mo)" />
            <rect x="16" y="32" width="100" height="92" rx="42" fill="url(#mg)" stroke="rgba(255,255,255,.55)" strokeWidth="1.5" />
            <ellipse cx="46" cy="48" rx="22" ry="8" fill="#fff" opacity=".35" transform="rotate(-18 46 48)" />
            <rect x="28" y="52" width="76" height="46" rx="23" fill="#0d1120" opacity=".88" />
            <g className="eyes">
              <circle cx="54" cy="74" r="10" fill="#fff" />
              <circle cx="82" cy="74" r="10" fill="#fff" />
              <circle className="pupil" cx="54" cy="74" r="5" fill="#0d1120" />
              <circle className="pupil" cx="82" cy="74" r="5" fill="#0d1120" />
            </g>
            <g className="sleepeyes" fill="none" stroke="#cfe0ff" strokeWidth="3" strokeLinecap="round">
              <path d="M44 74q10 8 20 0" />
              <path d="M72 74q10 8 20 0" />
            </g>
            <path d="M60 90q8 6 16 0" fill="none" stroke="#9fc8ff" strokeWidth="2.5" strokeLinecap="round" />
            <g className="arm">
              <rect x="6" y="98" width="24" height="12" rx="6" fill="url(#mg)" stroke="rgba(255,255,255,.5)" />
              <circle cx="8" cy="100" r="9" fill="url(#mg)" stroke="rgba(255,255,255,.55)" />
            </g>
            <g className="zz">
              <text x="30" y="30">z</text>
              <text x="16" y="16" style={{ fontSize: 11 }}>z</text>
            </g>
          </svg>
        </button>
        <button
          type="button"
          className="orbi-x"
          aria-label="Hide Orbi"
          onClick={() => toggleHidden(true)}
        >
          ✕
        </button>
      </div>

      {isOpen && (
        <section className="glass botbox" aria-label="Orbi assistant chat">
          <header>
            <div>
              <b>Orbi</b>
              <span className="dim" style={{ fontSize: 12, marginLeft: 8 }}>
                VoxBabel assistant
              </span>
            </div>
            <button
              type="button"
              className="x"
              aria-label="Close chat"
              onClick={() => {
                setOpen(false);
                onCloseForce?.();
              }}
            >
              ✕
            </button>
          </header>
          <div className="msgs" ref={logRef}>
            {msgs.map((m, i) => (
              <div key={i} className={`msg ${m.who === 'me' ? 'me' : ''}`}>
                {m.text}
              </div>
            ))}
          </div>
          <div className="chips">
            {suggestions.map((s) => (
              <button key={s} type="button" className="chip" onClick={() => ask(s)}>
                {s}
              </button>
            ))}
          </div>
          <form
            className="send"
            onSubmit={(e) => {
              e.preventDefault();
              ask(input);
            }}
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask Orbi…"
              aria-label="Message Orbi"
            />
            <button type="submit" aria-label="Send">
              ➤
            </button>
          </form>
        </section>
      )}
    </>
  );
}
