#!/usr/bin/env bash
# ==============================================================================
# VoxBabel — Development Environment Launch Script (Unix / macOS / WSL)
# ==============================================================================
set -e

echo "=========================================================="
echo "                VoxBabel Dev Launcher                     "
echo "=========================================================="

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"

# 1. Virtual environment check
if [ ! -d "$BACKEND_DIR/.venv" ]; then
    echo "[!] Virtual environment not found. Creating..."
    python3 -m venv "$BACKEND_DIR/.venv"
    source "$BACKEND_DIR/.venv/bin/activate"
    pip install --upgrade pip
    pip install -r "$BACKEND_DIR/requirements.txt"
else
    source "$BACKEND_DIR/.venv/bin/activate"
fi

# 2. Database migrations
echo "[*] Running database migrations..."
cd "$BACKEND_DIR"
alembic upgrade head

echo ""
echo "=========================================================="
echo "  To run VoxBabel locally, launch:"
echo ""
echo "  Backend:   cd backend && uvicorn app.main:app --reload --port 8000"
echo "  Frontend:  cd frontend && npm run dev"
echo ""
echo "  Web App:   http://localhost:5173"
echo "  API Docs:  http://127.0.0.1:8000/docs"
echo "=========================================================="
