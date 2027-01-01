"""A locally generated Ed25519 key pair and a stub JWKS, standing in for the auth service."""

import json
import time
import uuid
from typing import Any

import jwt
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from jwt.algorithms import OKPAlgorithm

KID = "test-key-1"


class TestKeys:
    """Signs tokens like the auth service and serves the matching JWKS."""

    __test__ = False  # not a pytest test class

    def __init__(self) -> None:
        self.private_key = Ed25519PrivateKey.generate()
        public = json.loads(OKPAlgorithm.to_jwk(self.private_key.public_key()))
        self.jwks: dict[str, Any] = {"keys": [{**public, "kid": KID, "alg": "EdDSA", "use": "sig"}]}

    def token(self, role: str = "courier", user_id: uuid.UUID | None = None, **overrides: Any) -> str:
        """An access token; `overrides` replace or (with None) remove claims."""
        now = int(time.time())
        claims: dict[str, Any] = {
            "sub": str(user_id or uuid.uuid4()),
            "email": f"{role}1@dashly.test",
            "name": "Arben Berisha",
            "role": role,
            "iss": "dashly-auth",
            "aud": "dashly",
            "iat": now,
            "exp": now + 900,
        }
        for key, value in overrides.items():
            if value is None:
                claims.pop(key, None)
            else:
                claims[key] = value
        return jwt.encode(claims, self.private_key, algorithm="EdDSA", headers={"kid": KID})

    async def resolve(self, token: str) -> Any:
        """A KeyResolver that looks the key up in the stub JWKS, like PyJWKClient does."""
        kid = str(jwt.get_unverified_header(token).get("kid"))
        return jwt.PyJWKSet.from_dict(self.jwks)[kid]
