"""A small client for the public gateway API, as a courier app would use it."""

import time
from typing import Any

import httpx

from delivery.logging import get_logger

log = get_logger(__name__)

# Refresh the access token this long before it expires.
REFRESH_MARGIN_SECONDS = 60


class ApiError(Exception):
    """The gateway answered with an error status."""

    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(f"{status} {code}: {message}")
        self.status = status
        self.code = code

    @property
    def retryable(self) -> bool:
        """Whether waiting and trying again could help (server trouble or rate limits)."""
        return self.status >= 500 or self.status == 429


class GatewayClient:
    """Signs in as one courier, keeps the access token fresh and calls the courier API."""

    def __init__(
        self, base_url: str, email: str, password: str, transport: httpx.AsyncBaseTransport | None = None
    ) -> None:
        # Each bot gets its own client, so each has its own refresh-token cookie.
        self._http = httpx.AsyncClient(base_url=base_url, timeout=10.0, transport=transport)
        self._email = email
        self._password = password
        self._token: str | None = None
        self._expires_at = 0.0
        self.user: dict[str, Any] = {}

    async def close(self) -> None:
        """Closes the connection pool."""
        await self._http.aclose()

    async def _sign_in(self) -> None:
        response = await self._http.post(
            "/api/auth/login", json={"email": self._email, "password": self._password}
        )
        self._store_session(_json_or_raise(response))
        log.info("signed in", courier=self._email)

    async def _refresh(self) -> None:
        response = await self._http.post("/api/auth/refresh")
        self._store_session(_json_or_raise(response))

    def _store_session(self, session: dict[str, Any]) -> None:
        self._token = str(session["accessToken"])
        self._expires_at = time.monotonic() + float(session.get("expiresIn", 900))
        self.user = dict(session.get("user", {}))

    async def ensure_session(self) -> None:
        """Signs in, or refreshes the token shortly before it expires (signing in again if that fails)."""
        if self._token is None:
            await self._sign_in()
            return
        if time.monotonic() < self._expires_at - REFRESH_MARGIN_SECONDS:
            return
        try:
            await self._refresh()
        except ApiError as exc:
            if exc.retryable:
                raise
            log.info("refresh token rejected, signing in again", courier=self._email)
            await self._sign_in()

    async def call(self, method: str, path: str, body: dict[str, Any] | None = None) -> dict[str, Any] | None:
        """Calls the API with the access token; signs in again once if the token was rejected."""
        await self.ensure_session()
        response = await self._send(method, path, body)
        if response.status_code == 401:
            self._token = None
            await self.ensure_session()
            response = await self._send(method, path, body)
        if response.status_code == 204:
            return None
        return _json_or_raise(response)

    async def _send(self, method: str, path: str, body: dict[str, Any] | None) -> httpx.Response:
        return await self._http.request(
            method, path, json=body, headers={"Authorization": f"Bearer {self._token}"}
        )


def _json_or_raise(response: httpx.Response) -> dict[str, Any]:
    if response.is_success:
        data = response.json()
        return data if isinstance(data, dict) else {}
    code, message = "http_error", response.reason_phrase
    try:
        error = response.json().get("error", {})
        code, message = str(error.get("code", code)), str(error.get("message", message))
    except ValueError, AttributeError:
        pass
    raise ApiError(response.status_code, code, message)
