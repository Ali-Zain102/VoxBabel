// VoxBabel — REST API Client
// Centralized fetch wrapper with typed error handling and API routing.

const API_BASE = '/api';

/**
 * Custom API Error class with HTTP status code and server detail.
 */
export class ApiError extends Error {
  constructor(message, status, detail = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

/**
 * Base JSON fetch wrapper.
 */
async function request(endpoint, options = {}) {
  const url = `${API_BASE}${endpoint}`;
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  let response;
  try {
    response = await fetch(url, { ...options, headers });
  } catch (err) {
    throw new ApiError(
      'Network error. Please check your internet connection or server status.',
      0,
      err.message,
    );
  }

  let data;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const errorMessage =
      (data && (data.detail || data.message || data.error)) ||
      `Request failed with status ${response.status}`;
    throw new ApiError(errorMessage, response.status, data);
  }

  return data;
}

/**
 * Create a new meeting room.
 * @param {string} hostName Display name of the meeting host.
 * @returns {Promise<{id: string, room_code: string, host_name: string, participants: Array}>}
 */
export async function createMeeting(hostName) {
  return request('/meetings', {
    method: 'POST',
    body: JSON.stringify({ host_name: hostName }),
  });
}

/**
 * Get meeting room details and active participants.
 * @param {string} roomCode The 6-character room code.
 */
export async function getMeeting(roomCode) {
  return request(`/meetings/${encodeURIComponent(roomCode.trim().toUpperCase())}`);
}

/**
 * Join an active meeting room with username and target language.
 * @param {string} roomCode
 * @param {string} username
 * @param {string} language
 */
export async function joinMeeting(roomCode, username, language) {
  return request(`/meetings/${encodeURIComponent(roomCode.trim().toUpperCase())}/join`, {
    method: 'POST',
    body: JSON.stringify({ username, language }),
  });
}

/**
 * Leave a meeting room.
 * @param {string} roomCode
 * @param {string} [participantId]
 * @param {string} [username]
 */
export async function leaveMeeting(roomCode, participantId = null, username = null) {
  return request(`/meetings/${encodeURIComponent(roomCode.trim().toUpperCase())}/leave`, {
    method: 'POST',
    body: JSON.stringify({
      participant_id: participantId,
      username,
    }),
  });
}

/**
 * Retrieve full transcript log for a meeting.
 * @param {string} roomCode
 */
export async function getTranscripts(roomCode) {
  return request(`/meetings/${encodeURIComponent(roomCode.trim().toUpperCase())}/transcripts`);
}
