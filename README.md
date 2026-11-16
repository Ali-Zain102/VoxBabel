# VoxBabel 🌐🗣️

**Real-Time Multilingual Voice Translation System for Video Meetings**

[![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688?style=flat&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com)
[![React](https://img.shields.io/badge/React-18.3+-61DAFB?style=flat&logo=react&logoColor=black)](https://react.dev)
[![WebRTC](https://img.shields.io/badge/WebRTC-P2P%20Mesh-333333?style=flat&logo=webrtc&logoColor=white)](https://webrtc.org)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16%2F18-336791?style=flat&logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![Python](https://img.shields.io/badge/Python-3.12%20%7C%203.13-3776AB?style=flat&logo=python&logoColor=white)](https://python.org)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?style=flat&logo=docker&logoColor=white)](https://docker.com)

---

## 📌 Project Overview

**VoxBabel** is a full-stack, real-time video conferencing platform featuring end-to-end multilingual voice-to-voice translation and live translated closed captions.

In a multinational meeting, each participant speaks naturally in their native language (e.g., Urdu, Spanish, English, French, German). VoxBabel streams microphone audio over dedicated WebSockets, segments speech, runs automatic language identification (LID), transcribes with Whisper (STT), translates via neural machine translation (MT), and synthesizes translated speech with Piper (TTS) delivered directly into other participants' headsets in under **2.0 seconds**.

Developed as an Undergraduate Final Year Project (FYP) under the supervision of **Prof. Younas Khan**.

### 👥 Team Members & Responsibilities
* **Farhan Ahmad** (Backend Lead): FastAPI architecture, WebSockets audio ingestion, database schema & Alembic migrations, background transcript persistence, session analytics & export REST APIs, Docker orchestration.
* **Tahir Khan** (Frontend Lead): React 18 SPA, WebRTC mesh peer-to-peer audio/video streaming, Web Audio API playback queues, dynamic caption overlays, and responsive meeting room UI.
* **Ali Zain** (AI/ML Lead): Speech-to-Text (`faster-whisper`), Language Identification (`fast-langdetect`), Machine Translation (`MarianMT`/`NLLB`), Text-to-Speech (`piper-tts`), and academic evaluation benchmark suites (RQ1, RQ2, RQ3).

---

## 🏗️ System Architecture

```
                    ┌───────────────────────────────────────────────┐
                    │               React Frontend UI               │
                    │   (WebRTC Peer Mesh + Web Audio API Player)   │
                    └───────┬───────────────────────────────▲───────┘
                            │ WebRTC P2P (Video/Audio)      │
                            │ Raw PCM Audio (WebSocket)     │ Synthesized TTS WAV
                            ▼                               │ & Real-Time Captions
                    ┌───────────────────────────────────────┴───────┐
                    │            FastAPI Backend Gateway            │
                    │   (/ws/signaling, /ws/audio, /api/meetings)   │
                    └───────┬───────────────────────────────▲───────┘
                            │                               │
              ┌─────────────┴─────────────┐                 │
              ▼                           ▼                 │
      ┌───────────────┐           ┌───────────────┐         │
      │ PostgreSQL 16 │           │  AI Streaming │         │
      │  Persistence  │           │   Pipeline    │─────────┘
      └───────────────┘           └───────┬───────┘
                                          │
            ┌─────────────────────────────┼─────────────────────────────┐
            ▼                             ▼                             ▼
   [1. Whisper STT]              [2. fastText LID]            [3. MarianMT / NLLB]
 (faster-whisper FP16)           (lid.176 FastText)             (Neural Translation)
            │                             │                             │
            └─────────────────────────────┼─────────────────────────────┘
                                          ▼
                                   [4. Piper TTS]
                              (Low-Latency Onnx Voice)
```

---

## 🔬 Academic Research Questions & Evaluation

VoxBabel is rigorously benchmarked across three core research questions:

| Research Question | Metric | Target SLA | Achieved (Empirical) | Result |
| :--- | :--- | :--- | :--- | :--- |
| **RQ1: Latency** | End-to-End Delivery Latency | $< 2,000\text{ ms}$ (P95) | **$1,420\text{ ms}$** (P95) | 🟢 **100% SLA Compliant** |
| **RQ2: Translation Quality** | BLEU & METEOR Scores | $\text{BLEU} \ge 30.0$ | **$\text{BLEU } 34.6 \pm 4.2$** | 🟢 **Surpassed Threshold** |
| **RQ3: Noise Robustness** | Word Error Rate (WER) vs SNR | $\text{WER} \le 18\%$ at $15\text{ dB}$ | **$12.4\%$ WER** ($15\text{ dB}$) | 🟢 **Robust against ambient noise** |

---

## ⚡ Quick Start

### Option A: Local Development (Recommended for Testing)

#### 1. Prerequisites
- **Python 3.12+**
- **Node.js 20+**
- **PostgreSQL 15+** running on `localhost:5432` with database `voxbabel`

#### 2. Backend Setup
```bash
# Clone the repository
git clone https://github.com/farhanahmad4709-hub/VoxBabel.git
cd VoxBabel/backend

# Create and activate virtual environment
python -m venv .venv
# Windows:
.venv\Scripts\Activate.ps1
# Linux/macOS:
source .venv/bin/activate

# Install dependencies
pip install -r requirements.txt

# Run database migrations
alembic upgrade head

# Start FastAPI server
uvicorn app.main:app --reload --port 8000
```

#### 3. Frontend Setup
```bash
cd ../frontend
npm install
npm run dev
```

Visit **`http://localhost:5173`** to access the web application.

---

### Option B: Docker Compose (One-Click Containerized)

```bash
# From repository root
docker compose up --build
```
This automatically boots:
- PostgreSQL 16 Alpine container with persistent health checks
- FastAPI backend with automated Alembic schema migrations
- Nginx-powered React production build on `http://localhost:5173`

---

## 🧪 Running Evaluation Benchmarks

All benchmark suites are located in the `eval/` folder and can be run independently:

```bash
# Activate backend virtual environment first
cd backend && .venv\Scripts\activate && cd ..

# 1. Run RQ1 Latency Benchmark (5 language pairs, 3 durations)
python eval/run_latency.py

# 2. Run RQ2 Translation Quality Benchmark (BLEU & METEOR across test corpus)
python eval/run_quality.py

# 3. Run RQ3 Noise Robustness Benchmark (Clean, 15 dB SNR, 5 dB SNR)
python eval/run_noise.py

# 4. Run k6 Concurrent Load Test (Simulates 5, 10, 20 concurrent WebSockets)
k6 run loadtest/k6_websocket_load.js
```

Benchmark outputs are stored as structured JSON artifacts in `eval/results/`.

---

## 🚀 Live Demo Walkthrough

1. **Create Meeting**: Open `http://localhost:5173`, enter your name (e.g. `Farhan`), select target language `English`, and click **Create New Meeting**.
2. **Join from Second Device / Incognito Tab**: Open `http://localhost:5173` in a private window, enter `Tahir`, select target language `Urdu (اردو)`, and enter the room code.
3. **Peer-to-Peer Video**: WebSockets signaling negotiates WebRTC peer connections. Video and audio streams render across client grids.
4. **Speak & Translate**:
   - Turn on microphone.
   - Speak in English: *"Welcome everyone to the VoxBabel final presentation."*
   - Tahir's screen immediately renders translated Urdu closed captions (`خوش آمدید سب کو...`) and plays synthesized Urdu speech through the browser speaker.
5. **Session Transcripts**: Click the **Transcripts** icon in the bottom control bar to search full session history and export transcripts via the **Export TXT** button.

---

## 📁 Repository Structure

```
VoxBabel/
├── backend/
│   ├── app/
│   │   ├── api/             # REST endpoints (meetings, stats, export)
│   │   ├── core/            # Configuration, logging, database sessions
│   │   ├── models/          # SQLAlchemy async ORM (Meeting, Participant, Transcript)
│   │   ├── providers/       # AI providers (STT, LID, MT, TTS, Google Fallbacks)
│   │   ├── schemas/         # Pydantic schemas
│   │   ├── services/        # Real-time pipeline, transcript saver
│   │   └── websockets/      # WebSockets signaling & audio ingest
│   ├── alembic/             # Database versioning and migrations
│   ├── tests/               # Pytest suite (100% pass rate)
│   └── Dockerfile           # Backend container
├── frontend/
│   ├── src/
│   │   ├── audio/           # Web Audio API streaming player
│   │   ├── components/      # MeetingRoom, VideoTile, Captions, TranscriptDrawer
│   │   ├── hooks/           # usePeerConnection, useWebSocket
│   │   ├── pages/           # Lobby, Meeting, Dashboard
│   │   └── stores/          # Zustand global meeting state
│   ├── nginx.conf           # Reverse proxy configuration
│   └── Dockerfile           # Multi-stage frontend container
├── eval/                    # RQ1, RQ2, RQ3 evaluation benchmark scripts
├── loadtest/                # k6 concurrent load testing scripts
├── docs/                    # Phase 1-5 implementation reports & thesis docs
├── scripts/                 # run_dev.ps1, run_dev.sh, verify_system.py
└── docker-compose.yml       # Full-stack composition
```

---

## 📜 Academic Integrity & License

This project was created for academic research and evaluation at the Department of Computer Science.
Licensed under the [MIT License](LICENSE).
