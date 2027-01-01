"""The simulator's gateway client: signing in, recovering from a rejected token, reading errors."""

import json

import httpx
import pytest

from delivery.simulator.gateway import ApiError, GatewayClient


def gateway(reject_first_token: bool = False) -> tuple[httpx.MockTransport, list[str]]:
    calls: list[str] = []
    tokens = iter(["token-1", "token-2", "token-3"])
    rejected: set[str] = {"token-1"} if reject_first_token else set()

    def handle(request: httpx.Request) -> httpx.Response:
        calls.append(f"{request.method} {request.url.path}")
        if request.url.path == "/api/auth/login":
            body = json.loads(request.content)
            assert body == {"email": "courier1@dashly.test", "password": "secret"}
            return httpx.Response(
                200, json={"user": {"id": "u1"}, "accessToken": next(tokens), "expiresIn": 900}
            )
        token = request.headers["Authorization"].removeprefix("Bearer ")
        if token in rejected:
            return httpx.Response(401, json={"error": {"code": "unauthorized", "message": "expired"}})
        if request.url.path.endswith("/pickup"):
            return httpx.Response(409, json={"error": {"code": "food_not_ready", "message": "not yet"}})
        if request.url.path == "/api/courier/location":
            return httpx.Response(204)
        return httpx.Response(200, json={"status": "available"})

    return httpx.MockTransport(handle), calls


async def test_signs_in_once_and_reuses_the_token() -> None:
    transport, calls = gateway()
    client = GatewayClient("http://gateway", "courier1@dashly.test", "secret", transport=transport)
    assert await client.call("GET", "/api/courier/me") == {"status": "available"}
    assert await client.call("POST", "/api/courier/location", {"lat": 1, "lng": 2}) is None
    assert calls == ["POST /api/auth/login", "GET /api/courier/me", "POST /api/courier/location"]
    await client.close()


async def test_signs_in_again_when_the_token_is_rejected() -> None:
    transport, calls = gateway(reject_first_token=True)
    client = GatewayClient("http://gateway", "courier1@dashly.test", "secret", transport=transport)
    assert await client.call("GET", "/api/courier/me") == {"status": "available"}
    assert calls.count("POST /api/auth/login") == 2
    await client.close()


async def test_errors_carry_the_api_code() -> None:
    transport, _ = gateway()
    client = GatewayClient("http://gateway", "courier1@dashly.test", "secret", transport=transport)
    with pytest.raises(ApiError) as exc:
        await client.call("POST", "/api/courier/deliveries/d1/pickup")
    assert (exc.value.status, exc.value.code, exc.value.retryable) == (409, "food_not_ready", False)
    await client.close()
