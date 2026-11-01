// VoxBabel — k6 WebSocket Audio Load Test
// Simulates 5, 10, and 20 concurrent participants streaming audio chunks.

import { check, sleep } from 'k6';
import ws from 'k6/ws';

export const options = {
  stages: [
    { duration: '15s', target: 5 },   // Ramp up to 5 concurrent participants
    { duration: '20s', target: 10 },  // Scale to 10 concurrent participants
    { duration: '20s', target: 20 },  // Peak load: 20 concurrent participants
    { duration: '10s', target: 0 },   // Cool down
  ],
  thresholds: {
    ws_session_duration: ['max>=10000'], // Sessions stay active
    checks: ['rate>0.95'],               // >95% successful responses
  },
};

const BASE_WS_URL = __ENV.WS_URL || 'ws://127.0.0.1:8000/ws';

export default function () {
  const roomCode = 'LOAD01';
  const peerId = `vu-${__VU}-${__ITER}`;
  const speakerName = `User_${__VU}`;
  const url = `${BASE_WS_URL}/audio/${roomCode}?peer_id=${peerId}&speaker_name=${speakerName}`;

  // Synthetic 16kHz audio chunk payload (1.5 seconds = 48,000 bytes base64 encoded)
  const mockAudioBase64 = 'AAAA'.repeat(12000);

  const res = ws.connect(url, {}, function (socket) {
    socket.on('open', function () {
      // Periodically stream audio chunks every 1.5 seconds
      socket.setInterval(function () {
        const payload = JSON.stringify({
          audio_base64: mockAudioBase64,
        });
        socket.send(payload);
      }, 1500);
    });

    socket.on('message', function (data) {
      try {
        const msg = JSON.parse(data);
        check(msg, {
          'received audio_processed': (m) => m.type === 'audio_processed',
          'has timings': (m) => m.timings !== undefined,
        });
      } catch (e) {
        // Ignore parsing errors on ping frames
      }
    });

    socket.on('close', function () {
      // Clean disconnect
    });

    socket.on('error', function (e) {
      console.error('WebSocket Error: ', e);
    });

    // Keep session alive for 20 seconds
    socket.setTimeout(function () {
      socket.close();
    }, 20000);
  });

  check(res, { 'connected successfully': (r) => r && r.status === 101 });
  sleep(1);
}
