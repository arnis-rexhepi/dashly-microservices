"""Checks messages against the shared JSON Schemas in `packages/contracts/schemas`.

The same schemas are used by the Go and Node services, so a message this service
accepts or sends means the same thing everywhere.
"""

import json
import re
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator, FormatChecker
from jsonschema.exceptions import ValidationError
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012

SCHEMA_BASE_URL = "https://schemas.dashly.dev"

_RFC3339 = re.compile(
    r"^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$",
)


def _format_checker() -> FormatChecker:
    """The standard checks plus a strict RFC 3339 `date-time`, like the Go and Node validators."""
    checker = FormatChecker()
    checker.checks("date-time", raises=ValueError)(_is_datetime)
    return checker


def _is_datetime(value: object) -> bool:
    if not isinstance(value, str):
        return True
    if not _RFC3339.match(value):
        return False
    # The pattern checks the shape; parsing rejects impossible dates such as February 30.
    datetime.fromisoformat(value.replace("z", "Z"))
    return True


class ContractError(ValueError):
    """A message or payload does not match its schema."""


def routing_key(event_type: str, version: int) -> str:
    """The topic routing key for a message, for example `order.created.v1`."""
    return f"{event_type}.v{version}"


@dataclass(frozen=True)
class Envelope:
    """A validated message: the shared wrapper plus its schema-checked `data`."""

    id: str
    type: str
    version: int
    source: str
    occurred_at: str
    correlation_id: str | None
    data: dict[str, Any]

    @property
    def routing_key(self) -> str:
        """The key the message travels under."""
        return routing_key(self.type, self.version)


class ContractValidator:
    """Loads every schema once and validates envelopes and event data."""

    def __init__(self, schemas_dir: Path) -> None:
        if not schemas_dir.is_dir():
            raise FileNotFoundError(f"contract schemas not found in {schemas_dir}")
        resources: list[tuple[str, Resource[Any]]] = []
        for path in sorted(schemas_dir.rglob("*.json")):
            doc = json.loads(path.read_text(encoding="utf-8"))
            uri = doc.get("$id") or f"{SCHEMA_BASE_URL}/{path.relative_to(schemas_dir).as_posix()}"
            resources.append((uri, Resource.from_contents(doc, default_specification=DRAFT202012)))
        self._registry: Registry[Any] = Registry().with_resources(resources)
        self._checker = _format_checker()
        self._validators: dict[str, Draft202012Validator] = {}
        for uri, resource in resources:
            self._validators[uri] = Draft202012Validator(
                resource.contents, registry=self._registry, format_checker=self._checker
            )

    def validate_data(self, event_type: str, version: int, data: Any) -> None:
        """Raises ContractError when `data` does not match the event's schema."""
        validator = self._validators.get(_data_schema_id(event_type, version))
        if validator is None:
            raise ContractError(f"no schema for {routing_key(event_type, version)}")
        _raise_first(validator, data, routing_key(event_type, version) + " data")

    def validate(self, raw: bytes) -> Envelope:
        """Parses raw message bytes and checks the envelope and its data."""
        try:
            doc = json.loads(raw)
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise ContractError(f"message is not valid JSON: {exc}") from exc
        _raise_first(self._validators[f"{SCHEMA_BASE_URL}/envelope.json"], doc, "envelope")
        self.validate_data(doc["type"], doc["version"], doc["data"])
        return Envelope(
            id=doc["id"],
            type=doc["type"],
            version=doc["version"],
            source=doc["source"],
            occurred_at=doc["occurredAt"],
            correlation_id=doc.get("correlationId"),
            data=doc["data"],
        )


def _data_schema_id(event_type: str, version: int) -> str:
    return f"{SCHEMA_BASE_URL}/events/{routing_key(event_type, version)}.json"


def _raise_first(validator: Draft202012Validator, instance: Any, what: str) -> None:
    errors: list[ValidationError] = sorted(validator.iter_errors(instance), key=lambda e: list(e.path))
    if errors:
        first = errors[0]
        where = "/".join(str(p) for p in first.path) or "(root)"
        raise ContractError(f"{what}: {where}: {first.message}")
