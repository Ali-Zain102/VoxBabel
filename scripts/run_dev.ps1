# ==============================================================================
# VoxBabel — Development Environment Launch Script (Windows PowerShell)
# ==============================================================================
# Usage:
#   .\scripts\run_dev.ps1
# ==============================================================================

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "                VoxBabel Dev Launcher                     " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

$ROOT_DIR = Split-Path -Parent $PSScriptRoot
$BACKEND_DIR = Join-Path $ROOT_DIR "backend"
$FRONTEND_DIR = Join-Path $ROOT_DIR "frontend"
$VENV_ACTIVATE = Join-Path $BACKEND_DIR ".venv\Scripts\Activate.ps1"

# 1. Check Python Venv
if (-not (Test-Path $VENV_ACTIVATE)) {
    Write-Host "[!] Virtual environment not found at $VENV_ACTIVATE" -ForegroundColor Red
    Write-Host "[*] Creating virtual environment..." -ForegroundColor Yellow
    python -m venv (Join-Path $BACKEND_DIR ".venv")
    & $VENV_ACTIVATE
    pip install -r (Join-Path $BACKEND_DIR "requirements.txt")
} else {
    Write-Host "[+] Found backend virtual environment." -ForegroundColor Green
}

# 2. Database Migrations
Write-Host "[*] Running database migrations..." -ForegroundColor Yellow
Push-Location $BACKEND_DIR
& $VENV_ACTIVATE
alembic upgrade head
Pop-Location

# 3. Instructions & Launch Options
Write-Host ""
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  To run VoxBabel locally, open two terminal windows:     " -ForegroundColor White
Write-Host "                                                          " -ForegroundColor White
Write-Host "  Terminal 1 (Backend):                                   " -ForegroundColor Green
Write-Host "    cd backend                                            " -ForegroundColor Gray
Write-Host "    .venv\Scripts\Activate.ps1                            " -ForegroundColor Gray
Write-Host "    uvicorn app.main:app --reload --port 8000             " -ForegroundColor Gray
Write-Host "                                                          " -ForegroundColor White
Write-Host "  Terminal 2 (Frontend):                                  " -ForegroundColor Green
Write-Host "    cd frontend                                           " -ForegroundColor Gray
Write-Host "    npm run dev                                           " -ForegroundColor Gray
Write-Host "                                                          " -ForegroundColor White
Write-Host "  Web App:  http://localhost:5173                         " -ForegroundColor Cyan
Write-Host "  API Docs: http://127.0.0.1:8000/docs                    " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
