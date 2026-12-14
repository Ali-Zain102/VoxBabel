// VoxBabel — WebSocket Client
// Manages real-time connections for WebRTC signaling, live sync, audio streaming, and captions.

function getWebSocketUrl(path) {
  const base = import.meta.env.VITE_WS_BASE;
  if (base) return `${base.replace(/\/$/, '')}${path}`;
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.host;
  return `${protocol}//${host}${path}`;
}

/**
 * Creates a WebRTC signaling & live-sync WebSocket connection with automatic reconnect.
 */
export function createSignalingSocket({
  roomCode,
  peerId,
  username,
  language,
  voiceGender = 'female',
  hostToken = null,
  onMessage,
  onError,
  onClose,
  onStatusChange,
}) {
  let ws = null;
  let heartbeat = null;
  let reconnectTimer = null;
  let attempts = 0;
  let manuallyClosed = false;

  function connect() {
    if (manuallyClosed) return;
    const params = new URLSearchParams({
      peer_id: peerId,
      username,
      language,
    });
    params.set('voice_gender', voiceGender === 'male' ? 'male' : 'female');
    if (hostToken) {
      params.set('host_token', hostToken);
    }
    const url = getWebSocketUrl(`/ws/signaling/${encodeURIComponent(roomCode)}?${params.toString()}`);
    ws = new WebSocket(url);

    ws.onopen = () => {
      attempts = 0;
      onStatusChange?.('connected');
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 25000);
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === 'pong') return;
        onMessage?.(data);
      } catch {
        // Ignore malformed frames
      }
    };

    ws.onerror = (err) => {
      onError?.(err);
    };

    ws.onclose = (ev) => {
      if (heartbeat) clearInterval(heartbeat);
      if (manuallyClosed || ev.code === 4001 || ev.code === 4003) {
        onClose?.(ev);
        return;
      }
      onStatusChange?.('reconnecting');
      const delay = Math.min(1000 * Math.pow(1.5, attempts), 8000);
      attempts += 1;
      reconnectTimer = setTimeout(connect, delay);
    };
  }

  connect();

  return {
    send: (data) => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(data));
      }
    },
    close: () => {
      manuallyClosed = true;
      if (heartbeat) clearInterval(heartbeat);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    },
    get socket() {
      return ws;
    },
  };
}

/**
 * Creates an audio stream WebSocket connection to ingest microphone chunks.
 */
export function createAudioSocket({ roomCode, peerId, speakerName, onMessage, onError }) {
  const url = getWebSocketUrl(
    `/ws/audio/${encodeURIComponent(roomCode)}?peer_id=${encodeURIComponent(peerId)}&speaker_name=${encodeURIComponent(speakerName)}`,
  );

  const ws = new WebSocket(url);

  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      onMessage?.(data);
    } catch {
      // Non-JSON packet
    }
  };

  ws.onerror = (err) => {
    onError?.(err);
  };

  return {
    sendAudio: (audioData) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(audioData);
      }
    },
    close: () => ws.close(),
    socket: ws,
  };
}

/**
 * Creates a dedicated live caption delivery WebSocket connection.
 */
export function createCaptionSocket({ roomCode, peerId, username, language, onCaption }) {
  const url = getWebSocketUrl(
    `/ws/captions/${encodeURIComponent(roomCode)}?peer_id=${encodeURIComponent(peerId)}&username=${encodeURIComponent(username)}&language=${encodeURIComponent(language)}`,
  );

  const ws = new WebSocket(url);

  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.type === 'caption') {
        onCaption?.(data);
      }
    } catch {
      // Ignore
    }
  };

  return {
    updateLanguage: (newLang) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'language_update', target_lang: newLang }));
      }
    },
    close: () => ws.close(),
    socket: ws,
  };
}
