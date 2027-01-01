"""One bot courier: goes online, wanders, answers offers, drives to the restaurant and the customer."""

import asyncio
import contextlib
import random
import time
from dataclasses import dataclass
from typing import Any

import httpx

from delivery.eta import Vehicle
from delivery.geo import GeoPoint
from delivery.logging import get_logger
from delivery.simulator.config import SimulatorSettings
from delivery.simulator.gateway import ApiError, GatewayClient
from delivery.simulator.movement import IDLE_SPEED_SHARE, random_point_near, speed_mps, step_toward

log = get_logger(__name__)

# Pause range before answering an offer, like a person reading it.
THINK_SECONDS = (2.0, 6.0)
# Sideways wobble per step, in metres.
JITTER_M = 4.0
MAX_BACKOFF_SECONDS = 30.0


@dataclass
class PendingAnswer:
    """An offer the bot has decided about but not yet answered."""

    delivery_id: str
    accept: bool
    answer_at: float


def _point(address: dict[str, Any]) -> GeoPoint:
    location = address["location"]
    return GeoPoint(float(location["lat"]), float(location["lng"]))


class CourierBot:
    """Behaves like a courier using the app, through the public API only (no database access)."""

    def __init__(
        self,
        email: str,
        vehicle: Vehicle,
        settings: SimulatorSettings,
        client: GatewayClient,
        rng: random.Random,
    ) -> None:
        self.email = email
        self.vehicle = vehicle
        self._settings = settings
        self._client = client
        self._rng = rng
        self._center = GeoPoint(settings.city_lat, settings.city_lng)
        self._position = random_point_near(self._center, settings.city_radius_m, rng)
        self._heading: float | None = None
        self._waypoint: GeoPoint | None = None
        self._pending: PendingAnswer | None = None
        self._waiting_for_food: str | None = None
        self._last_move = time.monotonic()
        self._log = log.bind(courier=email, vehicle=vehicle.value)

    async def run(self, stop: asyncio.Event) -> None:
        """Plays the courier until `stop` is set. Never raises: trouble means back off and retry."""
        backoff = 1.0
        while not stop.is_set():
            try:
                await self._tick()
                backoff = 1.0
                delay = self._settings.simulator_tick_seconds
            except ApiError as exc:
                if exc.retryable:
                    self._log.warning(
                        "gateway or service unavailable, backing off", error=str(exc), in_seconds=backoff
                    )
                else:
                    self._log.warning("request rejected", error=str(exc), in_seconds=backoff)
                delay, backoff = backoff, min(backoff * 2, MAX_BACKOFF_SECONDS)
            except httpx.HTTPError as exc:
                self._log.warning("gateway unreachable, backing off", error=str(exc), in_seconds=backoff)
                delay, backoff = backoff, min(backoff * 2, MAX_BACKOFF_SECONDS)
            except Exception:  # noqa: BLE001 - a bot must never crash the simulator
                self._log.exception("unexpected error, backing off", in_seconds=backoff)
                delay, backoff = backoff, min(backoff * 2, MAX_BACKOFF_SECONDS)
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(stop.wait(), timeout=delay)
        await self._go_offline()

    async def _tick(self) -> None:
        me = await self._client.call("GET", "/api/courier/me") or {}
        if me.get("status") == "offline":
            await self._go_online()
            return

        active = me.get("activeDelivery")
        offer = me.get("offer")
        if active:
            self._pending = None
            await self._drive(active)
        elif offer:
            await self._consider(offer)
        else:
            self._pending = None
            await self._wander()

    async def _go_online(self) -> None:
        await self._client.call(
            "POST",
            "/api/courier/status",
            {
                "online": True,
                "vehicle": self.vehicle.value,
                "location": {"lat": self._position.lat, "lng": self._position.lng},
            },
        )
        self._log.info("online", lat=round(self._position.lat, 5), lng=round(self._position.lng, 5))

    async def _go_offline(self) -> None:
        try:
            await self._client.call("POST", "/api/courier/status", {"online": False})
            self._log.info("offline")
        except ApiError, httpx.HTTPError:
            # Busy with a delivery or the gateway is gone; the service times silent couriers out.
            pass

    # --- Behaviour -------------------------------------------------------------------

    async def _consider(self, offer: dict[str, Any]) -> None:
        delivery_id = str(offer["deliveryId"])
        now = time.monotonic()
        if self._pending is None or self._pending.delivery_id != delivery_id:
            accept = self._rng.random() >= self._settings.simulator_decline_rate
            self._pending = PendingAnswer(delivery_id, accept, now + self._rng.uniform(*THINK_SECONDS))
            self._log.info("offer received", delivery_id=delivery_id, restaurant=offer.get("restaurantName"))
        # Keep reporting the position while thinking, so the bot stays in the match pool.
        await self._report(self._position)
        if now < self._pending.answer_at:
            return

        answer = "accept" if self._pending.accept else "decline"
        self._pending = None
        try:
            await self._client.call("POST", f"/api/courier/offers/{delivery_id}/{answer}")
            self._log.info(f"offer {answer}ed", delivery_id=delivery_id)
        except ApiError as exc:
            if exc.status != 409:
                raise
            self._log.info("offer no longer available", delivery_id=delivery_id)

    async def _drive(self, delivery: dict[str, Any]) -> None:
        delivery_id = str(delivery["id"])
        heading_to_restaurant = delivery["status"] == "assigned"
        target = _point(delivery["pickup"] if heading_to_restaurant else delivery["dropoff"])
        move = step_toward(self._position, target, self._step_length(1.0), self._rng, JITTER_M)
        self._position, self._heading = move.point, move.heading
        await self._report(move.point)
        if not move.arrived:
            return

        if heading_to_restaurant:
            await self._try_pickup(delivery_id)
        else:
            await self._client.call("POST", f"/api/courier/deliveries/{delivery_id}/deliver")
            self._log.info("delivered", delivery_id=delivery_id)

    async def _try_pickup(self, delivery_id: str) -> None:
        try:
            await self._client.call("POST", f"/api/courier/deliveries/{delivery_id}/pickup")
        except ApiError as exc:
            if exc.code != "food_not_ready":
                raise
            if self._waiting_for_food != delivery_id:
                self._log.info("waiting at the restaurant for the food", delivery_id=delivery_id)
                self._waiting_for_food = delivery_id
            return
        self._waiting_for_food = None
        self._log.info("picked up", delivery_id=delivery_id)

    async def _wander(self) -> None:
        if self._waypoint is None:
            self._waypoint = random_point_near(self._center, self._settings.city_radius_m, self._rng)
        move = step_toward(
            self._position, self._waypoint, self._step_length(IDLE_SPEED_SHARE), self._rng, JITTER_M
        )
        self._position, self._heading = move.point, move.heading
        if move.arrived:
            self._waypoint = None
        await self._report(move.point)

    # --- Helpers ----------------------------------------------------------------------

    def _step_length(self, share: float) -> float:
        """Metres covered since the last move at `share` of the vehicle's speed."""
        now = time.monotonic()
        elapsed = min(now - self._last_move, self._settings.simulator_tick_seconds * 3)
        self._last_move = now
        return speed_mps(self.vehicle, self._settings.simulator_speed_factor) * share * elapsed

    async def _report(self, point: GeoPoint) -> None:
        body: dict[str, Any] = {"lat": round(point.lat, 6), "lng": round(point.lng, 6)}
        if self._heading is not None:
            body["heading"] = self._heading % 360
        await self._client.call("POST", "/api/courier/location", body)
