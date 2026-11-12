# VoxBabel Backend — Main Entry Point
"""
VoxBabel: Real-Time AI-Powered Multilingual Voice Translation.
FastAPI application entry point.
"""

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from app.api.rest.meetings import router as meetings_router
from app.api.ws.audio_ingest import router as audio_router
from app.api.ws.captions import router as captions_router
from app.api.ws.signaling import router as signaling_router
from app.config import settings
from app.db.connection import engine
from app.providers import get_stt_provider

logging.basicConfig(
    level=logging.INFO if not settings.DEBUG else logging.DEBUG,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("voxbabel")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application startup and shutdown events."""
    logger.info("Starting %s in debug=%s mode", settings.APP_NAME, settings.DEBUG)
    try:
        async with engine.begin() as conn:
            await conn.execute(text("SELECT 1"))
        logger.info("Database connection successfully verified.")
    except Exception as exc:
        logger.warning(
            "Database connection not available at startup (%s). Ensure PostgreSQL is running.",
            exc,
        )

    # Warm up STT model in background so first spoken chunk has no cold-start delay
    stt = get_stt_provider()
    if hasattr(stt, "preload"):
        asyncio.create_task(stt.preload())

    yield

    logger.info("Shutting down %s...", settings.APP_NAME)
    await engine.dispose()
    logger.info("Database engine disposed.")


app = FastAPI(
    title=settings.APP_NAME,
    description="Real-time multilingual voice translation for video meetings",
    version="0.1.0",
    lifespan=lifespan,
)

# ── CORS ──
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── REST API Routers ──
app.include_router(meetings_router)

# ── WebSocket Routers ──
app.include_router(signaling_router)
app.include_router(audio_router)
app.include_router(captions_router)


@app.get("/health", tags=["system"])
async def health_check():
    """Service health check endpoint."""
    return {"status": "ok", "service": "voxbabel", "version": "0.1.0"}
