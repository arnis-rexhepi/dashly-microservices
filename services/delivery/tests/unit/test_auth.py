"""Access token verification (EdDSA, issuer, audience, expiry, role)."""

import time
import uuid
from typing import Any

import jwt
import pytest

from delivery.auth import JwksKeys, TokenVerifier
from delivery.errors import AppError
from tests.auth_keys import TestKeys

KEYS = TestKeys()
VERIFIER = TokenVerifier(KEYS.resolve)


async def test_valid_token_gives_the_user() -> None:
    user_id = uuid.uuid4()
    user = await VERIFIER.verify(KEYS.token(role="courier", user_id=user_id))
    assert user.id == user_id
    assert user.role == "courier"
    assert user.name == "Arben Berisha"
    assert user.email == "courier1@dashly.test"


@pytest.mark.parametrize(
    "overrides",
    [
        {"aud": "someone-else"},
        {"iss": "evil-issuer"},
        {"exp": int(time.time()) - 60},
        {"exp": None},
        {"sub": None},
        {"role": "superuser"},
        {"sub": "not-a-uuid"},
    ],
    ids=["audience", "issuer", "expired", "no-expiry", "no-subject", "unknown-role", "bad-subject"],
)
async def test_bad_tokens_are_rejected(overrides: dict[str, Any]) -> None:
    with pytest.raises(AppError) as exc:
        await VERIFIER.verify(KEYS.token(**overrides))
    assert exc.value.status == 401


async def test_token_signed_by_another_key_is_rejected() -> None:
    other = TestKeys()
    with pytest.raises(AppError) as exc:
        await VERIFIER.verify(other.token())
    assert exc.value.status == 401


async def test_only_eddsa_is_accepted() -> None:
    # A classic attack: sign with HMAC using the public key as the secret.
    forged = jwt.encode(
        {
            "sub": str(uuid.uuid4()),
            "role": "admin",
            "iss": "dashly-auth",
            "aud": "dashly",
            "exp": time.time() + 60,
        },
        "a-shared-secret-that-is-long-enough-for-hs256",
        algorithm="HS256",
        headers={"kid": "test-key-1"},
    )
    with pytest.raises(AppError) as exc:
        await VERIFIER.verify(forged)
    assert exc.value.status == 401


async def test_garbage_is_rejected() -> None:
    with pytest.raises(AppError) as exc:
        await VERIFIER.verify("not.a.token")
    assert exc.value.status == 401


async def test_keys_are_fetched_from_the_jwks_url(monkeypatch: pytest.MonkeyPatch) -> None:
    fetched: list[str] = []

    def fake_fetch(client: jwt.PyJWKClient) -> dict[str, Any]:
        fetched.append(client.uri)
        return KEYS.jwks

    monkeypatch.setattr(jwt.PyJWKClient, "fetch_data", fake_fetch)
    verifier = TokenVerifier(JwksKeys("http://auth:8081/.well-known/jwks.json"))
    user = await verifier.verify(KEYS.token(role="admin"))
    assert user.role == "admin"
    assert fetched == ["http://auth:8081/.well-known/jwks.json"]


async def test_unreachable_jwks_is_a_503(monkeypatch: pytest.MonkeyPatch) -> None:
    def broken_fetch(_client: jwt.PyJWKClient) -> dict[str, Any]:
        raise jwt.PyJWKClientConnectionError("connection refused")

    monkeypatch.setattr(jwt.PyJWKClient, "fetch_data", broken_fetch)
    verifier = TokenVerifier(JwksKeys("http://auth:8081/.well-known/jwks.json"))
    with pytest.raises(AppError) as exc:
        await verifier.verify(KEYS.token())
    assert exc.value.status == 503
