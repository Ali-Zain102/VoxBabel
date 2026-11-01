// VoxBabel — WebSocket Client
// Manages real-time connections for WebRTC signaling, audio streaming, and live caption delivery.

function getWebSocketUrl(path) {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.host;
  return `${protocol}//${host}${path}`;
}

/**
 * Creates a WebRTC signaling WebSocket connection.
 */
export function createSignalingSocket({ roomCode, peerId, username, language, onMessage, onError, onClose }) {
  const url = getWebSocketUrl(
    `/ws/signaling/${encodeURIComponent(roomCode)}?peer_id=${encodeURIComponent(peerId)}&username=${encodeURIComponent(username)}&language=${encodeURIComponent(language)}`
  );

  const ws = new WebSocket(url);

  ws.onopen = () => {
    // Start lightweight heartbeat
    ws._heartbeat = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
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

  ws.onclose = () => {
    if (ws._heartbeat) clearInterval(ws._heartbeat);
    onClose?.();
  };

  return {
    send: (data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(data));
      }
    },
    close: () => {
      if (ws._heartbeat) clearInterval(ws._heartbeat);
      ws.close();
    },
    socket: ws,
  };
}

/**
 * Creates an audio stream WebSocket connection to ingest microphone chunks.
 */
export function createAudioSocket({ roomCode, peerId, speakerName, onMessage, onError }) {
  const url = getWebSocketUrl(
    `/ws/audio/${encodeURIComponent(roomCode)}?peer_id=${encodeURIComponent(peerId)}&speaker_name=${encodeURIComponent(speakerName)}`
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
    `/ws/captions/${encodeURIComponent(roomCode)}?peer_id=${encodeURIComponent(peerId)}&username=${encodeURIComponent(username)}&language=${encodeURIComponent(language)}`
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
