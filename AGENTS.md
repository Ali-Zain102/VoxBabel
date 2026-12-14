# VoxBabel — Project Context & Agent Instructions

**VoxBabel** is a full-stack, real-time multilingual voice-to-voice translation and live captioning platform for WebRTC video meetings (target P95 end-to-end latency < 2,000 ms).

## Repository Layout
- `backend/` — FastAPI app (`app/main.py`), async SQLAlchemy + Alembic + PostgreSQL (`app/db/models.py`, `alembic/`), REST routes (`app/api/rest/meetings.py`), WebSockets (`app/api/ws/{signaling,audio_ingest,captions}.py`), streaming pipeline/VAD/session state (`app/core/`), AI providers (`app/providers/{stt,lid,mt,tts}/`), pytest suite (`tests/`).
- `frontend/` — React 18 + Vite 6 + Zustand 5 + React Router 6 SPA (`src/App.jsx`, `src/stores/meetingStore.js`), WebRTC P2P mesh (`src/webrtc/`), Web Audio API capture/playback (`src/audio/`), UI components (`src/components/{Lobby,MeetingRoom,HostControls,OrbiMascot}/`), SPA routing (`public/_redirects` for Cloudflare Pages).
- `deploy/huggingface-space/` — Hugging Face Space deployment (`app.py` mounts Gradio ZeroGPU probe at `/gradio` on hardcoded port `7860`, runs `alembic upgrade head`, serves FastAPI via uvicorn).
- `eval/` — Academic benchmark scripts (`run_latency.py`, `run_quality.py`, `run_noise.py`).
- `loadtest/` — k6 WebSocket load test (`k6_websocket_load.js`).
- `scripts/` & `docker-compose.yml` — Local dev runners (`run_dev.ps1`, `run_dev.sh`, `verify_system.py`) and full-stack Docker setup.

## Key Architecture & Configuration
- **AI Providers (`backend/app/config.py`, `backend/app/providers/__init__.py`):**
  - `STT_PROVIDER`: `"whisper"` (`faster-whisper`), `"groq"` (`whisper-large-v3-turbo`), or `"google"`. Note: when `STT_PROVIDER="whisper"` and `GROQ_API_KEY` is non-empty, `get_stt_provider()` selects `GroqSTT`.
  - `LID`: `FastTextLID` (`fast-langdetect`).
  - `MT_PROVIDER`: `"opus"` (`OpusMT`) or `"google"`.
  - `TTS_PROVIDER`: `"piper"` (`PiperTTS`) or `"google"` (`edge-tts` also listed in `pyproject.toml`).
- **Database Models (`backend/app/db/models.py`):** `Meeting`, `Participant`, `Transcript` (uses `JsonVariant` for PostgreSQL `JSONB` / SQLite `JSON` test compatibility).
- **WebRTC ICE / TURN (`backend/app/api/rest/meetings.py`):** `/api/meetings/ice-servers` issues STUN + optional `TURN_URL` / `TURN_USERNAME` / `TURN_CREDENTIAL` only for existing `room_code`s.
- **CORS (`backend/app/config.py`):** `CORS_ORIGINS` accepts either a JSON list or a comma-separated string (`NoDecode` + validator).

## Coding & Compatibility Rules
- **Python 3.10 compatibility for HF Space:** Even though CI uses Python 3.11 (`pyproject.toml` `target-version = "py311"`), Hugging Face Space runs Python 3.10. Do **not** use `from datetime import UTC` directly; use `from datetime import timezone` and `UTC = timezone.utc  # noqa: UP017` where needed.
- **Linting (`ruff`):** Line length 100; `B008` and `BLE001` are ignored in `backend/pyproject.toml`. Keep `ruff check .` clean.
- **Frontend routes (`frontend/src/App.jsx`):** `/`, `/meeting/:roomId`, `/host/:roomId`, `/dashboard`.
- **Max room size:** `MAX_PARTICIPANTS_PER_ROOM = 6` in `backend/app/api/rest/meetings.py`.

## Verification Commands (Match CI in `.github/workflows/ci.yml`)
- **Backend** (run inside `backend/`):
  - `ruff check .`
  - `pytest`
- **Frontend** (run inside `frontend/`):
  - `npm run lint`
  - `npm run build`

## Git Remotes & Workflow
- `personal` (**default push target**): `https://github.com/Ali-Zain102/VoxBabel.git` (`main` tracks `personal/main`)
- `origin` (**upstream / Farhan's repo**): `https://github.com/farhanahmad4709-hub/VoxBabel.git` — only push here or open PRs to `origin` when explicitly requested.
