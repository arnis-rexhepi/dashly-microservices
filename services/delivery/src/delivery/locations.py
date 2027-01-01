"""Live courier positions in Redis.

- A GEO set holds the couriers who are available, so the nearest ones to a restaurant
  can be found with one `GEOSEARCH`.
- A small hash per courier holds the last position. It expires after a short TTL, so a
  courier whose app went silent drops out of matching on its own.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

from redis.asyncio import Redis
from redis.typing import EncodableT, FieldT

from delivery.geo import GeoPoint
from delivery.matching import Candidate


@dataclass(frozen=True, slots=True)
class Position:
    """A courier's last reported position."""

    point: GeoPoint
    heading: float | None
    recorded_at: datetime


class LocationStore:
    """Reads and writes courier positions and availability in Redis."""

    def __init__(self, redis: Redis, prefix: str, ttl_seconds: int) -> None:
        self._redis = redis
        self._prefix = prefix
        self._ttl = ttl_seconds
        self.available_key = f"{prefix}couriers:available"

    def _position_key(self, courier_id: UUID) -> str:
        return f"{self._prefix}courier:{courier_id}:position"

    async def ping(self) -> None:
        """Raises when Redis does not answer."""
        await self._redis.ping()

    async def save(self, courier_id: UUID, position: Position, available: bool) -> None:
        """Stores the latest position and puts the courier in (or takes them out of) the match pool."""
        key = self._position_key(courier_id)
        fields: dict[FieldT, EncodableT] = {
            "lat": repr(position.point.lat),
            "lng": repr(position.point.lng),
            "recordedAt": position.recorded_at.isoformat(),
        }
        if position.heading is not None:
            fields["heading"] = repr(position.heading)
        async with self._redis.pipeline(transaction=True) as pipe:
            pipe.delete(key)
            pipe.hset(key, mapping=fields)
            pipe.expire(key, self._ttl)
            if available:
                pipe.geoadd(self.available_key, (position.point.lng, position.point.lat, str(courier_id)))
            else:
                pipe.zrem(self.available_key, str(courier_id))
            await pipe.execute()

    async def set_available(self, courier_id: UUID, available: bool) -> None:
        """Adds a courier to the match pool at their last fresh position, or removes them."""
        if not available:
            await self._redis.zrem(self.available_key, str(courier_id))
            return
        position = await self.get(courier_id)
        if position is not None:
            await self._redis.geoadd(
                self.available_key, (position.point.lng, position.point.lat, str(courier_id))
            )

    async def get(self, courier_id: UUID) -> Position | None:
        """The courier's last position, or None when they have been silent too long."""
        raw: dict[str, str] = await self._redis.hgetall(self._position_key(courier_id))  # type: ignore[assignment]
        return _parse(raw)

    async def get_many(self, courier_ids: Iterable[UUID]) -> dict[UUID, Position]:
        """Last fresh positions of several couriers."""
        ids = list(courier_ids)
        if not ids:
            return {}
        async with self._redis.pipeline(transaction=False) as pipe:
            for courier_id in ids:
                pipe.hgetall(self._position_key(courier_id))
            results = await pipe.execute()
        out: dict[UUID, Position] = {}
        for courier_id, raw in zip(ids, results, strict=True):
            position = _parse(raw)
            if position is not None:
                out[courier_id] = position
        return out

    async def nearby(self, point: GeoPoint, radius_m: float, limit: int = 25) -> list[Candidate]:
        """Available couriers within `radius_m` of `point`, nearest first.

        Members whose position hash expired (a silent app) are removed from the pool here.
        """
        found = await self._redis.geosearch(
            self.available_key,
            longitude=point.lng,
            latitude=point.lat,
            radius=radius_m,
            unit="m",
            sort="ASC",
            count=limit,
            withdist=True,
        )
        # With withdist=True each hit is a [member, distance] pair.
        hits: list[list[Any]] = list(found)  # type: ignore[arg-type]
        candidates = [Candidate(UUID(str(member)), float(dist)) for member, dist in hits]
        if not candidates:
            return []
        async with self._redis.pipeline(transaction=False) as pipe:
            for c in candidates:
                pipe.exists(self._position_key(c.courier_id))
            alive = await pipe.execute()
        stale = [str(c.courier_id) for c, ok in zip(candidates, alive, strict=True) if not ok]
        if stale:
            await self._redis.zrem(self.available_key, *stale)
        return [c for c, ok in zip(candidates, alive, strict=True) if ok]

    async def acquire(self, name: str, courier_id: UUID, interval_ms: int) -> bool:
        """A per-courier rate limit: True at most once per `interval_ms` for the same name."""
        key = f"{self._prefix}courier:{courier_id}:{name}"
        return bool(await self._redis.set(key, "1", nx=True, px=interval_ms))


def _parse(raw: dict[str, str]) -> Position | None:
    if not raw or "lat" not in raw or "lng" not in raw:
        return None
    heading = raw.get("heading")
    return Position(
        point=GeoPoint(float(raw["lat"]), float(raw["lng"])),
        heading=float(heading) if heading is not None else None,
        recorded_at=datetime.fromisoformat(raw["recordedAt"]),
    )
