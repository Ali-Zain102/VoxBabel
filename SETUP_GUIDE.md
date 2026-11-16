# VoxBabel — Complete Cross-Platform Setup & Run Guide 🚀

This guide provides step-by-step instructions for cloning, setting up, and running **VoxBabel** on any new laptop or development environment (Windows, macOS, or Linux).

---

## 📋 System Prerequisites

Before starting, ensure the following software is installed on the target machine:

| Component | Minimum Version | Check Command | Download / Install |
| :--- | :--- | :--- | :--- |
| **Git** | Any modern version | `git --version` | [git-scm.com](https://git-scm.com/) |
| **Python** | 3.11, 3.12, or 3.13 | `python --version` | [python.org](https://www.python.org/) |
| **Node.js & npm** | Node 18+ (LTS) | `node -v` & `npm -v` | [nodejs.org](https://nodejs.org/) |
| **PostgreSQL** | 15, 16, or 18 | `psql --version` | [postgresql.org](https://www.postgresql.org/) (or use Docker) |

---

## 📥 Step 1: Clone the Repository

Open your terminal (PowerShell, Command Prompt, or Bash) and clone the project:

```bash
git clone https://github.com/farhanahmad4709-hub/VoxBabel.git
cd VoxBabel
```

---

## 🗄️ Step 2: Database Setup (PostgreSQL)

You can choose either **Option A (Local PostgreSQL)** or **Option B (Docker PostgreSQL)**.

### Option A: Local PostgreSQL (Recommended)

1. Open `psql` or `pgAdmin` and create the `voxbabel` database:
   ```sql
   CREATE DATABASE voxbabel;
   ```
   *(Or run in terminal: `createdb -U postgres voxbabel`)*

2. **Restore from the included database backup:**
   A pre-configured database backup `voxbabel_backup.sql` is provided in the root directory. Restore it directly:
   
   - **Windows (PowerShell):**
     ```powershell
     $env:PGPASSWORD="your_postgres_password"
     psql -U postgres -h localhost -p 5432 -d voxbabel -f voxbabel_backup.sql
     ```
   - **macOS / Linux:**
     ```bash
     PGPASSWORD="your_postgres_password" psql -U postgres -h localhost -p 5432 -d voxbabel -f voxbabel_backup.sql
     ```

   *(Alternatively, if you prefer generating clean tables from scratch instead of restoring old records, simply run `alembic upgrade head` in Step 3).*

---

### Option B: Docker PostgreSQL (No local installation needed)

If you don't have PostgreSQL installed on the laptop, run the database container with Docker:

```bash
docker compose up -d db
```
This spins up PostgreSQL on `localhost:5432` with user `postgres` and password `postgres`.

---

## ⚙️ Step 3: Configure Environment Variables

1. In the root directory, create a `.env` file (copy from `.env.example`):
   ```bash
   cp .env.example .env
   ```
2. Also copy it into the `backend/` directory:
   ```bash
   cp .env.example backend/.env
   ```
3. Open `backend/.env` (and root `.env`) in your text editor and adjust your database password:
   ```ini
   DEBUG=true
   
   # Replace 'your_postgres_password' with your actual local PostgreSQL password:
   DATABASE_URL=postgresql+asyncpg://postgres:your_postgres_password@localhost:5432/voxbabel
   
   # AI Provider options
   STT_PROVIDER=whisper
   WHISPER_MODEL_SIZE=base
   MT_PROVIDER=opus
   TTS_PROVIDER=piper
   
   # Optional: Fast Cloud Whisper STT for low-latency testing
   GROQ_API_KEY=
   ```

---

## 🐍 Step 4: Backend Setup & Launch

Open a dedicated terminal window for the backend:

### On Windows (PowerShell):

```powershell
# 1. Navigate to backend directory
cd backend

# 2. Create Python virtual environment
python -m venv .venv

# 3. Activate the virtual environment
.\.venv\Scripts\Activate.ps1
# (If execution policy error occurs, run: Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass)

# 4. Install backend dependencies
pip install --upgrade pip
pip install -r requirements.txt

# 5. Apply database migrations (ensures all tables & indexes are up to date)
alembic upgrade head

# 6. Start the FastAPI development server
uvicorn app.main:app --reload --port 8000
```

### On macOS / Linux (Bash):

```bash
# 1. Navigate to backend directory
cd backend

# 2. Create Python virtual environment
python3 -m venv .venv

# 3. Activate virtual environment
source .venv/bin/activate

# 4. Install backend dependencies
pip install --upgrade pip
pip install -r requirements.txt

# 5. Apply database migrations
alembic upgrade head

# 6. Start the FastAPI development server
uvicorn app.main:app --reload --port 8000
```

> **Backend is running at:** `http://127.0.0.1:8000`  
> **Interactive Swagger API Docs:** `http://127.0.0.1:8000/docs`

---

## ⚛️ Step 5: Frontend Setup & Launch

Open a **second** terminal window for the React frontend:

```bash
# 1. Navigate to frontend directory
cd frontend

# 2. Install Node dependencies
npm install

# 3. Launch Vite development server
npm run dev
```

> **Frontend Web App is running at:** `http://localhost:5173/`

---

## 🧪 Step 6: Test VoxBabel

1. Open your browser and go to `http://localhost:5173/`.
2. Allow browser permissions for **Microphone and Camera**.
3. Enter your name, select your preferred language (e.g. `English`), and click **Create Meeting**.
4. To test with another participant on the same machine:
   - Copy the 6-character Room Code (e.g., `AB12CD`).
   - Open an Incognito window (or a different browser such as Edge/Firefox).
   - Enter a different name (e.g., `Tahir`), select another language (e.g., `Urdu (اردو)`), paste the Room Code, and click **Join Meeting**.
5. Unmute your microphone and speak:
   - The speaker will see live transcribed English captions.
   - The listener will see live translated Urdu captions and hear the synthesized voice!

---

## 🌐 Step 7: Sharing Over Internet (Cloudflare Tunnel)

To test with a friend on another network or laptop:

1. Download and install [Cloudflare Tunnel (`cloudflared`)](https://developers.cloudflare.com/cloudflare-one/connections/connect-apps/install-and-setup/installation/).
2. Keep Backend (`8000`) and Frontend (`5173`) running.
3. In a third terminal window, run:
   ```bash
   cloudflared tunnel --edge-ip-version 4 --url http://localhost:5173
   ```
4. Copy the generated `https://<random-name>.trycloudflare.com` URL and send it to your friend along with the 6-character room code.
5. Your friend can open the link on their laptop or phone and join the multilingual video call!

---

## 🐳 Alternative: Running Entirely with Docker

If Docker Desktop is installed, you can start the entire stack (PostgreSQL + Backend + Frontend) in one command:

```bash
docker compose up --build
```

- Frontend: `http://localhost:5173`
- Backend: `http://localhost:8000`
- Database: Automatic PostgreSQL container

---

## 🔧 Common Troubleshooting & FAQ

| Problem | Cause | Solution |
| :--- | :--- | :--- |
| **`alembic upgrade head` fails with connection refused** | PostgreSQL service is stopped or port is wrong. | Ensure PostgreSQL service is running on port 5432 and check password in `backend/.env`. |
| **`failed to open audio: metadata_errors`** | PyAV 14+ removed `metadata_errors`. | Built-in compatibility patch in `app/providers/stt/whisper.py` already handles this automatically. |
| **Microphone not capturing on phone/external device** | Browser security blocks mic/cam on plain `http://` IP. | Access via `localhost` or via HTTPS tunnel (`https://....trycloudflare.com`). |
| **First speech chunk takes longer (~5s)** | Whisper model weights loading on first run. | Subsequent utterances run in ~1.2s-2.0s. Preload runs automatically at server startup. |
| **Need faster & higher accuracy STT** | Local CPU compute limits. | Set `STT_PROVIDER=groq` and supply a free `GROQ_API_KEY` in `backend/.env`. |
