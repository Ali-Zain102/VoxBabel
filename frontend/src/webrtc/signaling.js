// VoxBabel — WebRTC Signaling Helpers
// Convenience helpers for formatting and transmitting SDP and ICE frames.

export function sendOffer(signalingClient, toPeerId, offer) {
  signalingClient.send({
    type: 'offer',
    to_peer_id: toPeerId,
    payload: offer,
  });
}

export function sendAnswer(signalingClient, toPeerId, answer) {
  signalingClient.send({
    type: 'answer',
    to_peer_id: toPeerId,
    payload: answer,
  });
}

export function sendIceCandidate(signalingClient, toPeerId, candidate) {
  signalingClient.send({
    type: 'ice_candidate',
    to_peer_id: toPeerId,
    payload: candidate,
  });
}

export function sendLanguageUpdate(signalingClient, language) {
  signalingClient.send({
    type: 'language_update',
    target_lang: language,
  });
}
