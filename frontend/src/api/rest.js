// VoxBabel — REST API Client
// Centralized fetch wrapper with typed error handling and API routing.

const API_BASE = import.meta.env.VITE_API_BASE || '/api';

export class ApiError extends Error {
  constructor(message, status, detail = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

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

  const contentType = response.headers.get('content-type') || '';
  let data = null;
  if (contentType.includes('application/json')) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  } else {
    data = await response.text();
  }

  if (!response.ok) {
    const errorMessage =
      (data && typeof data === 'object' && (data.detail || data.message || data.error)) ||
      (typeof data === 'string' && data) ||
      `Request failed with status ${response.status}`;
    throw new ApiError(errorMessage, response.status, data);
  }

  return data;
}

export async function createMeeting(hostName, options = {}) {
  return request('/meetings', {
    method: 'POST',
    body: JSON.stringify({
      host_name: hostName,
      title: options.title || undefined,
      agenda: options.agenda || undefined,
      scheduled_time: options.scheduledTime || undefined,
      language: options.language || 'en',
      room_code: options.roomCode || undefined,
    }),
  });
}

export async function getMeeting(roomCode) {
  return request(`/meetings/${encodeURIComponent(roomCode.trim().toUpperCase())}`);
}

export async function joinMeeting(roomCode, username, language, passcode = null) {
  return request(`/meetings/${encodeURIComponent(roomCode.trim().toUpperCase())}/join`, {
    method: 'POST',
    body: JSON.stringify({ username, language, passcode: passcode || undefined }),
  });
}

export async function leaveMeeting(roomCode, participantId = null, username = null) {
  return request(`/meetings/${encodeURIComponent(roomCode.trim().toUpperCase())}/leave`, {
    method: 'POST',
    body: JSON.stringify({
      participant_id: participantId,
      username,
    }),
  });
}

export async function getTranscripts(roomCode) {
  return request(`/meetings/${encodeURIComponent(roomCode.trim().toUpperCase())}/transcripts`);
}

export async function exportTranscriptTxt(roomCode) {
  return request(`/meetings/${encodeURIComponent(roomCode.trim().toUpperCase())}/export/txt`);
}

export async function getHostState(roomCode, hostToken) {
  return request(`/meetings/${encodeURIComponent(roomCode.trim().toUpperCase())}/host-state`, {
    headers: { 'X-Host-Token': hostToken },
  });
}

export async function exportAttendanceCsv(roomCode, hostToken) {
  return request(`/meetings/${encodeURIComponent(roomCode.trim().toUpperCase())}/attendance/csv`, {
    headers: { 'X-Host-Token': hostToken },
  });
}

export async function exportPollResults(roomCode, hostToken) {
  return request(`/meetings/${encodeURIComponent(roomCode.trim().toUpperCase())}/poll/export`, {
    headers: { 'X-Host-Token': hostToken },
  });
}

export async function getIceServers(roomCode) {
  return request(`/meetings/ice-servers?room_code=${encodeURIComponent(roomCode.trim().toUpperCase())}`);
}
