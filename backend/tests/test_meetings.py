# VoxBabel Backend — Meeting API Tests
"""
Unit and integration tests for Meeting CRUD, validation, and capacity enforcement.
"""

import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_health_check(client: AsyncClient):
    """Test health check endpoint."""
    response = await client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert data["service"] == "voxbabel"


@pytest.mark.asyncio
async def test_create_meeting(client: AsyncClient):
    """Test creating a new meeting room."""
    payload = {"host_name": "Farhan Ahmad"}
    response = await client.post("/api/meetings", json=payload)
    assert response.status_code == 201

    data = response.json()
    assert "room_code" in data
    assert len(data["room_code"]) == 6
    assert data["host_name"] == "Farhan Ahmad"
    assert "id" in data
    # Host should be automatically registered as participant
    assert len(data["participants"]) == 1
    assert data["participants"][0]["username"] == "Farhan Ahmad"


@pytest.mark.asyncio
async def test_create_meeting_empty_host_name(client: AsyncClient):
    """Test validation rejection for blank host name."""
    response = await client.post("/api/meetings", json={"host_name": "   "})
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_get_meeting_success(client: AsyncClient):
    """Test fetching meeting details by room code."""
    # Create meeting
    create_res = await client.post("/api/meetings", json={"host_name": "Host User"})
    room_code = create_res.json()["room_code"]

    # Fetch meeting
    get_res = await client.get(f"/api/meetings/{room_code}")
    assert get_res.status_code == 200
    data = get_res.json()
    assert data["room_code"] == room_code
    assert data["host_name"] == "Host User"


@pytest.mark.asyncio
async def test_get_meeting_not_found(client: AsyncClient):
    """Test 404 response for unknown room code."""
    response = await client.get("/api/meetings/NONEXIST")
    assert response.status_code == 404
    assert "not found" in response.json()["detail"].lower()


@pytest.mark.asyncio
async def test_join_meeting_success(client: AsyncClient):
    """Test joining an existing meeting room."""
    create_res = await client.post("/api/meetings", json={"host_name": "Host User"})
    room_code = create_res.json()["room_code"]

    join_payload = {"username": "Ali Zain", "language": "ur"}
    join_res = await client.post(f"/api/meetings/{room_code}/join", json=join_payload)
    assert join_res.status_code == 200

    data = join_res.json()
    assert data["username"] == "Ali Zain"
    assert data["language"] == "ur"
    assert "id" in data

    # Verify meeting now has 2 participants
    get_res = await client.get(f"/api/meetings/{room_code}")
    assert len(get_res.json()["participants"]) == 2


@pytest.mark.asyncio
async def test_join_meeting_invalid_language(client: AsyncClient):
    """Test validation rejection for unsupported language code."""
    create_res = await client.post("/api/meetings", json={"host_name": "Host User"})
    room_code = create_res.json()["room_code"]

    join_payload = {"username": "Tahir Khan", "language": "elvish"}
    join_res = await client.post(f"/api/meetings/{room_code}/join", json=join_payload)
    assert join_res.status_code == 422


@pytest.mark.asyncio
async def test_join_meeting_max_capacity(client: AsyncClient):
    """Test enforcement of room capacity (max 6 participants)."""
    create_res = await client.post("/api/meetings", json={"host_name": "Participant 1"})
    room_code = create_res.json()["room_code"]

    # Add 5 more participants (1 host + 5 = 6 participants)
    for i in range(2, 7):
        join_res = await client.post(
            f"/api/meetings/{room_code}/join",
            json={"username": f"Participant {i}", "language": "en"},
        )
        assert join_res.status_code == 200

    # 7th participant should be rejected with 400
    overflow_res = await client.post(
        f"/api/meetings/{room_code}/join",
        json={"username": "Participant 7", "language": "en"},
    )
    assert overflow_res.status_code == 400
    assert "full" in overflow_res.json()["detail"].lower()


@pytest.mark.asyncio
async def test_leave_meeting(client: AsyncClient):
    """Test marking a participant as left."""
    create_res = await client.post("/api/meetings", json={"host_name": "Host User"})
    room_code = create_res.json()["room_code"]

    join_res = await client.post(
        f"/api/meetings/{room_code}/join",
        json={"username": "Tahir Khan", "language": "ur"},
    )
    participant_id = join_res.json()["id"]

    leave_res = await client.post(
        f"/api/meetings/{room_code}/leave",
        json={"participant_id": participant_id},
    )
    assert leave_res.status_code == 200
    assert leave_res.json()["status"] == "ok"
