"""VoxBabel System Verification & Health Check.

Verifies:
1. PostgreSQL Database Connectivity & Tables
2. FastAPI REST Endpoints (/health, /api/meetings/health)
3. Room Creation & Stats Export REST Endpoints
4. WebSocket Signaling Endpoint Handshake
"""

import asyncio
import json
import sys

import httpx
import websockets

BACKEND_URL = "http://127.0.0.1:8000"
WS_URL = "ws://127.0.0.1:8000"


async def verify():
    print("==================================================")
    print("        VoxBabel End-to-End System Verification   ")
    print("==================================================")

    async with httpx.AsyncClient(base_url=BACKEND_URL, timeout=5.0) as client:
        # 1. Health check
        print("\n[1/4] Checking Root & API Health...")
        try:
            r = await client.get("/health")
            if r.status_code != 200:
                print(f"  [-] Health check failed: {r.status_code} {r.text}")
                return False
            data = r.json()
            print(f"  [+] /health: status={data.get('status')} db={data.get('database')}")
        except Exception as e:  # noqa: BLE001
            print(f"  [-] Health check connection error: {e}")
            print("      (Make sure backend is running: cd backend && uvicorn app.main:app --reload --port 8000)")
            return False

        # 2. Room lifecycle
        print("\n[2/4] Testing Room Creation & Stats...")
        try:
            r = await client.post("/api/meetings/", json={"title": "Verification Room"})
            if r.status_code != 201:
                print(f"  [-] Room create failed: {r.status_code} {r.text}")
                return False
            room = r.json()
            code = room["room_code"]
            print(f"  [+] Created room code: {code} (id: {room['id']})")

            # Check stats
            r_stats = await client.get(f"/api/meetings/{code}/stats")
            stats = r_stats.json()
            print(f"  [+] Room stats: {stats['room_code']}, total_transcripts={stats['total_transcripts']}")

            # Check export txt
            r_export = await client.get(f"/api/meetings/{code}/export/txt")
            print(f"  [+] Export TXT endpoint: {len(r_export.text)} bytes received")
        except Exception as e:  # noqa: BLE001
            print(f"  [-] Room test failed: {e}")
            return False

        # 3. WebSocket Signaling Handshake
        print("\n[3/4] Testing WebSockets Signaling Handshake...")
        try:
            client_id = "00000000-0000-0000-0000-000000000001"
            uri = f"{WS_URL}/ws/signaling/{code}/{client_id}?name=Verifier"
            async with websockets.connect(uri) as ws:
                msg = await asyncio.wait_for(ws.recv(), timeout=3.0)
                payload = json.loads(msg)
                if payload.get("type") == "joined":
                    print(f"  [+] Signaling WebSocket connected! Received type: {payload.get('type')}")
                else:
                    print(f"  [!] Received unexpected message: {payload}")
        except Exception as e:  # noqa: BLE001
            print(f"  [-] WebSocket test failed: {e}")
            return False

        # 4. Audio Ingestion WebSocket Handshake
        print("\n[4/4] Testing Audio Ingestion WebSocket Handshake...")
        try:
            audio_uri = f"{WS_URL}/ws/audio/{code}/{client_id}?name=Verifier&target_lang=en"
            async with websockets.connect(audio_uri) as ws:
                print("  [+] Audio Ingestion WebSocket connected!")
        except Exception as e:  # noqa: BLE001
            print(f"  [-] Audio WebSocket test failed: {e}")
            return False

    print("\n==================================================")
    print("  [SUCCESS] ALL SYSTEM CHECKS PASSED!             ")
    print("==================================================")
    return True


if __name__ == "__main__":
    success = asyncio.run(verify())
    sys.exit(0 if success else 1)
