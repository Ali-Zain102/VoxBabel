// VoxBabel — Zustand Meeting Store
import { create } from 'zustand';

const getInitialSession = () => {
  try {
    const raw = sessionStorage.getItem('voxbabel_session');
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

const initialSession = getInitialSession();

export const useMeetingStore = create((set) => ({
  // ── State ──
  roomId: initialSession.roomId || null,
  roomCode: initialSession.roomCode || null,
  username: initialSession.username || '',
  participantId: initialSession.participantId || null,
  myLanguage: initialSession.language || 'en',
  isAudioEnabled: true,
  participants: [],
  captions: [],

  // ── Actions ──
  setUserSession: ({ roomId, roomCode, username, participantId, language }) => {
    try {
      sessionStorage.setItem(
        'voxbabel_session',
        JSON.stringify({ roomId, roomCode, username, participantId, language })
      );
    } catch {
      // Ignore sessionStorage errors
    }
    set({
      roomId,
      roomCode,
      username,
      participantId,
      myLanguage: language || 'en',
    });
  },

  setRoomId: (roomId) => set({ roomId }),
  setRoomCode: (roomCode) => set({ roomCode }),
  setUsername: (username) => set({ username }),
  setLanguage: (lang) => set({ myLanguage: lang }),

  setParticipants: (participants) => set({ participants }),

  addParticipant: (participant) =>
    set((state) => ({
      participants: [...state.participants.filter((p) => p.id !== participant.id), participant],
    })),

  removeParticipant: (id) =>
    set((state) => ({
      participants: state.participants.filter((p) => p.id !== id),
    })),

  addCaption: (caption) =>
    set((state) => ({ captions: [...state.captions, caption] })),

  clearCaptions: () => set({ captions: [] }),

  toggleAudio: () =>
    set((state) => ({ isAudioEnabled: !state.isAudioEnabled })),
}));
