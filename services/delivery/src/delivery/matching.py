"""Matching rules: which courier gets an offer next, and when a search gives up.

Everything here is pure (no database, no Redis, no clock) so the rules can be tested
exhaustively; the dispatcher feeds in the current state and applies the result.
"""

from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import StrEnum
from uuid import UUID


@dataclass(frozen=True, slots=True)
class MatchingRules:
    """Tunables for offering deliveries to couriers."""

    offer_timeout: timedelta = timedelta(seconds=30)
    search_radius_m: float = 5000
    max_offers: int = 5
    search_timeout: timedelta = timedelta(minutes=3)


@dataclass(frozen=True, slots=True)
class Candidate:
    """A courier near the pickup, with their distance to it."""

    courier_id: UUID
    distance_m: float


@dataclass(frozen=True, slots=True)
class SearchState:
    """The parts of a delivery that decide what the dispatcher does next."""

    status: str
    offers_made: int
    search_started_at: datetime
    offer_expires_at: datetime | None


class Step(StrEnum):
    """What the dispatcher should do with a delivery right now."""

    WAIT = "wait"  # an offer is out and has not expired yet
    EXPIRE_OFFER = "expire_offer"  # the offered courier did not answer in time
    OFFER = "offer"  # look for the next courier
    FAIL = "fail"  # give up: too many offers or searched too long


def next_step(state: SearchState, now: datetime, rules: MatchingRules) -> Step:
    """Decides the next step for a delivery that is searching or has an offer out."""
    if state.status == "offered":
        if state.offer_expires_at is not None and now < state.offer_expires_at:
            return Step.WAIT
        return Step.EXPIRE_OFFER
    if state.offers_made >= rules.max_offers:
        return Step.FAIL
    if now - state.search_started_at >= rules.search_timeout:
        return Step.FAIL
    return Step.OFFER


def rank_candidates(
    candidates: Iterable[Candidate], excluded: Collection[UUID], radius_m: float
) -> list[Candidate]:
    """Couriers that may get the offer, nearest first.

    Drops couriers outside the radius and those who already declined or let this
    delivery's offer expire, so nobody is asked twice.
    """
    eligible = [c for c in candidates if c.distance_m <= radius_m and c.courier_id not in excluded]
    return sorted(eligible, key=lambda c: (c.distance_m, str(c.courier_id)))


def choose_courier(ranked: Sequence[Candidate], free: Collection[UUID]) -> Candidate | None:
    """The nearest ranked courier who is still free (available and without another offer)."""
    return next((c for c in ranked if c.courier_id in free), None)


def offer_expiry(now: datetime, rules: MatchingRules) -> datetime:
    """When a new offer made now runs out."""
    return now + rules.offer_timeout
