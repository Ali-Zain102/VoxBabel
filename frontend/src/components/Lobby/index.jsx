// VoxBabel — Lobby Component
// Allows creating a new meeting room or joining an existing one.

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createMeeting, joinMeeting } from '../../api/rest';
import { useMeetingStore } from '../../stores/meetingStore';
import './Lobby.css';

const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'ur', label: 'Urdu (اردو)' },
  { code: 'zh', label: 'Chinese (中文)' },
  { code: 'ar', label: 'Arabic (العربية)' },
  { code: 'es', label: 'Spanish (Español)' },
];

export default function Lobby() {
  const navigate = useNavigate();
  const { setUserSession, myLanguage, setLanguage } = useMeetingStore();

  const [username, setLocalUsername] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const handleCreate = async (e) => {
    e.preventDefault();
    const trimmedUser = username.trim();
    if (!trimmedUser) {
      setError('Please enter your name.');
      return;
    }

    setError(null);
    setLoading(true);
    try {
      const meeting = await createMeeting(trimmedUser);
      const hostParticipant = meeting.participants?.[0];

      setUserSession({
        roomId: meeting.id,
        roomCode: meeting.room_code,
        username: trimmedUser,
        participantId: hostParticipant?.id || null,
        language: myLanguage,
      });

      navigate(`/meeting/${meeting.room_code}`);
    } catch (err) {
      setError(err.message || 'Failed to create meeting room.');
    } finally {
      setLoading(false);
    }
  };

  const handleJoin = async (e) => {
    e.preventDefault();
    const trimmedUser = username.trim();
    const trimmedCode = joinCode.trim().toUpperCase();

    if (!trimmedUser) {
      setError('Please enter your name.');
      return;
    }
    if (!trimmedCode) {
      setError('Please enter a 6-character room code.');
      return;
    }

    setError(null);
    setLoading(true);
    try {
      const participant = await joinMeeting(trimmedCode, trimmedUser, myLanguage);

      setUserSession({
        roomId: participant.meeting_id,
        roomCode: trimmedCode,
        username: trimmedUser,
        participantId: participant.id,
        language: myLanguage,
      });

      navigate(`/meeting/${trimmedCode}`);
    } catch (err) {
      setError(err.message || 'Failed to join meeting room.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="lobby-container">
      <div className="lobby-header">
        <h1 className="lobby-title">VoxBabel</h1>
        <p className="lobby-subtitle">
          Real-Time Multilingual Voice Translation for Video Meetings
        </p>
      </div>

      <div className="lobby-card">
        {error && <div className="lobby-error">{error}</div>}

        <div className="lobby-form-group">
          <label className="lobby-label" htmlFor="username">
            Your Name
          </label>
          <input
            id="username"
            type="text"
            className="lobby-input"
            placeholder="e.g. Farhan Ahmad"
            value={username}
            onChange={(e) => setLocalUsername(e.target.value)}
            disabled={loading}
            maxLength={100}
          />
        </div>

        <div className="lobby-form-group">
          <label className="lobby-label" htmlFor="language">
            Preferred Translation Language
          </label>
          <select
            id="language"
            className="lobby-select"
            value={myLanguage}
            onChange={(e) => setLanguage(e.target.value)}
            disabled={loading}
          >
            {LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          className="lobby-btn lobby-btn-primary"
          onClick={handleCreate}
          disabled={loading}
        >
          {loading ? 'Creating...' : 'Create New Meeting'}
        </button>

        <div className="lobby-divider">
          <span>or join existing</span>
        </div>

        <form onSubmit={handleJoin}>
          <div className="lobby-form-group">
            <label className="lobby-label" htmlFor="roomCode">
              Room Code
            </label>
            <input
              id="roomCode"
              type="text"
              className="lobby-input"
              placeholder="e.g. K8M2P9"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              disabled={loading}
              maxLength={16}
            />
          </div>

          <button
            type="submit"
            className="lobby-btn lobby-btn-secondary"
            disabled={loading}
          >
            {loading ? 'Connecting...' : 'Join Meeting'}
          </button>
        </form>
      </div>
    </div>
  );
}
