"""Verifies access tokens from the auth service and exposes the caller to the routes.

The gateway checks tokens too, but every service checks again (defence in depth):
a service never trusts a header that only claims who the user is.
"""

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Annotated, Any
from uuid import UUID

import jwt
from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from delivery.errors import AppError

TOKEN_ISSUER = "dashly-auth"  # noqa: S105 - a claim value, not a secret
TOKEN_AUDIENCE = "dashly"  # noqa: S105 - a claim value, not a secret
ROLES = frozenset({"customer", "restaurant", "courier", "admin"})
# Small allowance for clocks that are a few seconds apart.
CLOCK_LEEWAY_SECONDS = 5


@dataclass(frozen=True, slots=True)
class AuthUser:
    """The signed-in caller, taken from a verified access token."""

    id: UUID
    email: str
    name: str
    role: str


type KeyResolver = Callable[[str], Awaitable[Any]]


class JwksKeys:
    """Finds the public key for a token in the auth service's JWKS.

    Keys are cached; an unknown key id triggers a refetch (rate limited), which is how
    a key rotation reaches this service without a restart.
    """

    def __init__(self, jwks_url: str) -> None:
        self._client = jwt.PyJWKClient(
            jwks_url, cache_keys=True, lifespan=300, timeout=3, cooldown_duration=30
        )

    async def __call__(self, token: str) -> Any:
        # PyJWKClient does blocking HTTP; keep it off the event loop.
        return await asyncio.to_thread(self._client.get_signing_key_from_jwt, token)


class TokenVerifier:
    """Checks the signature (EdDSA only), issuer, audience and expiry of access tokens."""

    def __init__(self, resolve_key: KeyResolver) -> None:
        self._resolve_key = resolve_key

    async def verify(self, token: str) -> AuthUser:
        """Returns the user in the token, or raises a 401 AppError (503 if the keys cannot be fetched)."""
        try:
            key = await self._resolve_key(token)
            claims = jwt.decode(
                token,
                key,
                algorithms=["EdDSA"],
                audience=TOKEN_AUDIENCE,
                issuer=TOKEN_ISSUER,
                leeway=CLOCK_LEEWAY_SECONDS,
                options={"require": ["exp", "sub", "iss", "aud"]},
            )
        except jwt.PyJWKClientConnectionError as exc:
            raise AppError.unavailable("Sign-in keys are unavailable. Try again shortly.") from exc
        except jwt.PyJWTError as exc:
            raise AppError.unauthorized("Your session has expired. Sign in again.") from exc

        role = claims.get("role")
        try:
            user_id = UUID(str(claims["sub"]))
        except ValueError as exc:
            raise AppError.unauthorized() from exc
        if role not in ROLES:
            raise AppError.unauthorized()
        email, name = claims.get("email"), claims.get("name")
        return AuthUser(
            id=user_id,
            email=email if isinstance(email, str) else "",
            name=name if isinstance(name, str) else "",
            role=role,
        )


_bearer = HTTPBearer(auto_error=False, description="Access token from `POST /auth/login`.")


async def current_user(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> AuthUser:
    """FastAPI dependency: the verified caller, or 401."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise AppError.unauthorized()
    verifier: TokenVerifier = request.app.state.container.verifier
    return await verifier.verify(credentials.credentials)


def require_role(*roles: str) -> Callable[[AuthUser], Awaitable[AuthUser]]:
    """FastAPI dependency factory: lets only signed-in users with one of `roles` through (403 otherwise)."""

    async def dependency(user: Annotated[AuthUser, Depends(current_user)]) -> AuthUser:
        if roles and user.role not in roles:
            raise AppError.forbidden()
        return user

    return dependency
