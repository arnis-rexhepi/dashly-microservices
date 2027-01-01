"""Which courier gets the next offer, and when a search gives up."""

import uuid
from datetime import timedelta

from delivery.matching import (
    Candidate,
    MatchingRules,
    SearchState,
    Step,
    choose_courier,
    next_step,
    offer_expiry,
    rank_candidates,
)
from tests.factories import NOW

RULES = MatchingRules()
A, B, C, D = (uuid.uuid4() for _ in range(4))


def state(**overrides: object) -> SearchState:
    values: dict[str, object] = {
        "status": "searching",
        "offers_made": 0,
        "search_started_at": NOW,
        "offer_expires_at": None,
    }
    values.update(overrides)
    return SearchState(**values)  # type: ignore[arg-type]


# --- Ranking -------------------------------------------------------------------------


def test_nearest_courier_comes_first() -> None:
    ranked = rank_candidates([Candidate(A, 900), Candidate(B, 120), Candidate(C, 450)], set(), 5000)
    assert [c.courier_id for c in ranked] == [B, C, A]


def test_couriers_who_declined_or_let_it_expire_are_never_asked_again() -> None:
    ranked = rank_candidates([Candidate(A, 100), Candidate(B, 200), Candidate(C, 300)], {A, C}, 5000)
    assert [c.courier_id for c in ranked] == [B]


def test_couriers_outside_the_radius_are_ignored() -> None:
    ranked = rank_candidates([Candidate(A, 4999), Candidate(B, 5000), Candidate(C, 5001)], set(), 5000)
    assert {c.courier_id for c in ranked} == {A, B}


def test_ties_are_broken_the_same_way_every_time() -> None:
    first = rank_candidates([Candidate(A, 100), Candidate(B, 100)], set(), 5000)
    second = rank_candidates([Candidate(B, 100), Candidate(A, 100)], set(), 5000)
    assert first == second


def test_choose_skips_couriers_who_are_no_longer_free() -> None:
    ranked = [Candidate(A, 100), Candidate(B, 200), Candidate(C, 300)]
    assert choose_courier(ranked, {B, C}) == Candidate(B, 200)


def test_choose_returns_none_when_nobody_is_free() -> None:
    assert choose_courier([Candidate(A, 100)], {D}) is None
    assert choose_courier([], {A}) is None


# --- Offer expiry and giving up --------------------------------------------------------


def test_offer_lasts_thirty_seconds() -> None:
    assert offer_expiry(NOW, RULES) == NOW + timedelta(seconds=30)


def test_open_offer_waits_for_an_answer() -> None:
    s = state(status="offered", offers_made=1, offer_expires_at=NOW + timedelta(seconds=1))
    assert next_step(s, NOW, RULES) is Step.WAIT


def test_offer_expires_at_its_deadline() -> None:
    s = state(status="offered", offers_made=1, offer_expires_at=NOW)
    assert next_step(s, NOW, RULES) is Step.EXPIRE_OFFER


def test_offer_without_deadline_counts_as_expired() -> None:
    assert next_step(state(status="offered", offers_made=1), NOW, RULES) is Step.EXPIRE_OFFER


def test_searching_delivery_gets_offered() -> None:
    assert next_step(state(), NOW, RULES) is Step.OFFER


def test_gives_up_after_five_offers() -> None:
    assert next_step(state(offers_made=4), NOW, RULES) is Step.OFFER
    assert next_step(state(offers_made=5), NOW, RULES) is Step.FAIL


def test_gives_up_after_three_minutes() -> None:
    almost = NOW + timedelta(minutes=3) - timedelta(seconds=1)
    assert next_step(state(), almost, RULES) is Step.OFFER
    assert next_step(state(), NOW + timedelta(minutes=3), RULES) is Step.FAIL


def test_an_open_offer_is_allowed_to_finish_after_three_minutes() -> None:
    s = state(status="offered", offers_made=1, offer_expires_at=NOW + timedelta(minutes=4))
    assert next_step(s, NOW + timedelta(minutes=3, seconds=10), RULES) is Step.WAIT


def test_five_unanswered_offers_end_the_search() -> None:
    """Plays the dispatcher loop: every offer expires, then the search must fail."""
    rules = MatchingRules(search_timeout=timedelta(hours=1))
    now = NOW
    s = state()
    steps: list[Step] = []
    for _ in range(100):
        step = next_step(s, now, rules)
        steps.append(step)
        if step is Step.FAIL:
            break
        if step is Step.OFFER:
            s = state(
                status="offered", offers_made=s.offers_made + 1, offer_expires_at=offer_expiry(now, rules)
            )
        elif step is Step.EXPIRE_OFFER:
            s = state(offers_made=s.offers_made)
        now += timedelta(seconds=10)
    assert steps.count(Step.OFFER) == 5
    assert steps.count(Step.EXPIRE_OFFER) == 5
    assert steps[-1] is Step.FAIL


def test_custom_rules_are_respected() -> None:
    rules = MatchingRules(max_offers=2, search_timeout=timedelta(seconds=60))
    assert next_step(state(offers_made=2), NOW, rules) is Step.FAIL
    assert next_step(state(), NOW + timedelta(seconds=61), rules) is Step.FAIL
