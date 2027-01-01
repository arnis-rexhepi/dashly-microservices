"""Fixtures shared by unit and integration tests."""

import pytest

from delivery.contracts import ContractValidator
from tests.factories import CONTRACTS


@pytest.fixture(scope="session")
def validator() -> ContractValidator:
    """The real contract schemas from packages/contracts."""
    return ContractValidator(CONTRACTS)
