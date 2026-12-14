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

const saveSession = (next) => {
  try {
    sessionStorage.setItem('voxbabel_session', JSON.stringify(next));
  } catch {
    // Ignore sessionStorage errors
  }
};

export const useMeetingStore = create((set, get) => ({
  // ── Session Identity ──
  roomId: initialSession.roomId || null,
  roomCode: initialSession.roomCode || null,
  username: initialSession.username || '',
  participantId: initialSession.participantId || null,
  myLanguage: initialSession.language || 'en',
  voiceGender: initialSession.voiceGender || 'female',
  hostToken: initialSession.hostToken || null,
  role: initialSession.role || 'member',
  initialMic: initialSession.initialMic !== undefined ? initialSession.initialMic : true,
  initialCam: initialSession.initialCam !== undefined ? initialSession.initialCam : false,
  joinStatus: initialSession.joinStatus || 'joined', // joined | waiting | denied | removed | ended | locked

  // ── Live Room State ──
  roomSettings: null,
  peers: [], // array of { peer_id, username, language, role, mic, cam, hand, share, spotlight, speaking, chat_blocked, breakout_room, bg }
  waiting: [],
  chatMessages: [],
  captions: [],
  poll: null,
  breakoutRooms: [],
  breakoutsOpen: false,
  breakoutEndsAt: null,
  recording: { status: 'idle', elapsed_sec: 0, started_by: null, saved: [] },
  requests: [],
  actionLog: [],
  attendance: [],
  isAudioEnabled: true,

  // ── Actions ──
  setUserSession: (payload) => {
    const current = get();
    const next = {
      roomId: payload.roomId ?? current.roomId,
      roomCode: payload.roomCode ?? current.roomCode,
      username: payload.username ?? current.username,
      participantId: payload.participantId ?? current.participantId,
      language: payload.language ?? current.myLanguage,
      hostToken: payload.hostToken !== undefined ? payload.hostToken : current.hostToken,
      role: payload.role ?? current.role,
      initialMic: payload.initialMic !== undefined ? payload.initialMic : current.initialMic,
      initialCam: payload.initialCam !== undefined ? payload.initialCam : current.initialCam,
      joinStatus: payload.joinStatus ?? 'joined',
    };
    saveSession(next);
    set({
      roomId: next.roomId,
      roomCode: next.roomCode,
      username: next.username,
      participantId: next.participantId,
      myLanguage: next.language,
      hostToken: next.hostToken,
      role: next.role,
      initialMic: next.initialMic,
      initialCam: next.initialCam,
      joinStatus: next.joinStatus,
    });
  },

  setLanguage: (lang) => {
    set({ myLanguage: lang });
    const s = getInitialSession();
    saveSession({ ...s, language: lang });
  },

  setVoiceGender: (voiceGender) => {
    set({ voiceGender });
    const s = getInitialSession();
    saveSession({ ...s, voiceGender });
  },

  setJoinStatus: (joinStatus) => set({ joinStatus }),
  setRole: (role) => set({ role }),
  setInitialMedia: ({ mic, cam }) => {
    const s = getInitialSession();
    const next = {
      ...s,
      ...(mic !== undefined ? { initialMic: mic } : {}),
      ...(cam !== undefined ? { initialCam: cam } : {}),
    };
    saveSession(next);
    set({
      ...(mic !== undefined ? { initialMic: mic } : {}),
      ...(cam !== undefined ? { initialCam: cam } : {}),
    });
  },
  setHostToken: (hostToken) => {
    set({ hostToken });
    const s = getInitialSession();
    saveSession({ ...s, hostToken, role: 'host' });
  },

  applyRoomState: (state) => {
    if (!state) return;
    set({
      roomSettings: state.settings || null,
      peers: state.peers || [],
      waiting: state.waiting || [],
      chatMessages: state.chat_messages || [],
      poll: state.poll || null,
      breakoutRooms: state.breakout_rooms || [],
      breakoutsOpen: !!state.breakouts_open,
      breakoutEndsAt: state.breakout_ends_at || null,
      recording: state.recording || { status: 'idle', elapsed_sec: 0, saved: [] },
      requests: state.requests || [],
      actionLog: state.action_log || [],
      attendance: state.attendance || [],
    });
  },

  upsertPeer: (peer) =>
    set((state) => {
      const exists = state.peers.some((p) => p.peer_id === peer.peer_id);
      if (exists) {
        return {
          peers: state.peers.map((p) => (p.peer_id === peer.peer_id ? { ...p, ...peer } : p)),
        };
      }
      return { peers: [...state.peers, peer] };
    }),

  removePeer: (peerId) =>
    set((state) => ({
      peers: state.peers.filter((p) => p.peer_id !== peerId),
    })),

  setRoomSettings: (roomSettings) => set({ roomSettings }),
  addChatMessage: (msg) =>
    set((state) => ({
      chatMessages: [...state.chatMessages.filter((m) => m.id !== msg.id), msg],
    })),
  markChatDeleted: (messageId) =>
    set((state) => ({
      chatMessages: state.chatMessages.map((m) =>
        m.id === messageId ? { ...m, deleted: true, text: '[Message deleted by host]' } : m,
      ),
    })),
  setPoll: (poll) => set({ poll }),
  setRecording: (recording) => set({ recording }),
  setBreakouts: ({ breakout_rooms, breakouts_open, breakout_ends_at }) =>
    set({
      breakoutRooms: breakout_rooms || [],
      breakoutsOpen: !!breakouts_open,
      breakoutEndsAt: breakout_ends_at || null,
    }),
  setRequests: (requests) => set({ requests }),

  addCaption: (caption) =>
    set((state) => ({ captions: [...state.captions.slice(-100), caption] })),
  clearCaptions: () => set({ captions: [] }),
  toggleAudio: () => set((state) => ({ isAudioEnabled: !state.isAudioEnabled })),
}));
