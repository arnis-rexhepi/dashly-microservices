"""Whether the real infrastructure is available for integration tests."""

import os

import pytest

REQUIRED = ("TEST_DATABASE_URL", "REDIS_URL", "RABBITMQ_URL")
MISSING = [name for name in REQUIRED if not os.environ.get(name)]

requires_infra = pytest.mark.skipif(bool(MISSING), reason=f"integration env not set: {', '.join(MISSING)}")
