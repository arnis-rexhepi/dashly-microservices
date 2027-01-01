import { describe, expect, it } from 'vitest';
import { sessionHintFor } from '@/lib/auth/session-hint';
import { homeAfterSignIn, roleForPath } from '@/lib/auth/roles';
import { distanceMeters, stepToward } from '@/lib/geo';
import { attemptFor } from '@/lib/orders/idempotency';
import { buildTimeline, canCustomerCancel } from '@/lib/orders/status';
import { shortId } from '@/lib/utils';

describe('order timeline', () => {
  it('marks reached steps done and the next one current', () => {
    const entries = buildTimeline({
      status: 'preparing',
      timeline: [
        { step: 'placed', at: '2026-12-21T12:00:00Z' },
        { step: 'paid', at: '2026-12-21T12:01:00Z' },
        { step: 'accepted', at: '2026-12-21T12:02:00Z' },
      ],
      cancellationReason: null,
      refundStatus: 'none',
    });
    expect(entries.map((entry) => entry.state)).toEqual([
      'done',
      'done',
      'done',
      'current',
      'upcoming',
      'upcoming',
      'upcoming',
    ]);
  });

  it('ends a cancelled order with the reason and the refund', () => {
    const entries = buildTimeline({
      status: 'cancelled',
      timeline: [
        { step: 'placed', at: '2026-12-21T12:00:00Z' },
        { step: 'paid', at: '2026-12-21T12:01:00Z' },
        { step: 'cancelled', at: '2026-12-21T12:06:00Z' },
      ],
      cancellationReason: 'restaurant_timeout',
      refundStatus: 'pending',
    });
    expect(entries.map((entry) => entry.step)).toEqual(['placed', 'paid', 'cancelled', 'refunded']);
    expect(entries[2]?.hint).toMatch(/did not confirm/);
    expect(entries[3]).toMatchObject({ label: 'Refund on its way', state: 'current' });
  });

  it('lets customers cancel only before the kitchen accepts', () => {
    expect(canCustomerCancel('pending_payment')).toBe(true);
    expect(canCustomerCancel('paid')).toBe(true);
    expect(canCustomerCancel('preparing')).toBe(false);
  });
});

describe('idempotency keys', () => {
  it('reuses the key for a retry of the same order and makes a new one when it changes', () => {
    let next = 0;
    const newKey = () => `key-${++next}`;
    const first = attemptFor(null, { items: [1] }, newKey);
    expect(attemptFor(first, { items: [1] }, newKey).key).toBe('key-1');
    expect(attemptFor(first, { items: [1, 2] }, newKey).key).toBe('key-2');
  });
});

describe('roles', () => {
  it('maps paths to the role that owns them', () => {
    expect(roleForPath('/partner/menu')).toBe('restaurant');
    expect(roleForPath('/orders/1')).toBe('customer');
    expect(roleForPath('/r/qebaptore')).toBeNull();
  });

  it('only follows safe "next" links the role may open', () => {
    expect(homeAfterSignIn('customer', '/orders/1')).toBe('/orders/1');
    expect(homeAfterSignIn('customer', '//evil.example')).toBe('/');
    expect(homeAfterSignIn('courier', '/admin')).toBe('/courier');
    expect(homeAfterSignIn('restaurant', null)).toBe('/partner');
  });
});

describe('session hint cookie', () => {
  it('mirrors a new refresh cookie on the whole site', () => {
    const hint = sessionHintFor('login', 200, [
      'dashly_refresh=abc; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure',
    ]);
    expect(hint).toBe('dashly_session=1; Path=/; Max-Age=2592000; SameSite=Lax; Secure');
  });

  it('clears the hint when the session ends', () => {
    expect(sessionHintFor('logout', 204, ['dashly_refresh=; Path=/api/auth; Max-Age=0'])).toContain(
      'Max-Age=0',
    );
    expect(sessionHintFor('refresh', 401, [])).toContain('Max-Age=0');
    expect(sessionHintFor('me', 200, [])).toBeNull();
  });
});

describe('geo helpers', () => {
  it('moves toward a target and stops exactly on it', () => {
    const from = { lat: 42.6629, lng: 21.1655 };
    const to = { lat: 42.6571, lng: 21.1607 };
    const step = stepToward(from, to, 100);
    expect(step.arrived).toBe(false);
    expect(Math.round(distanceMeters(from, step.position))).toBe(100);
    expect(stepToward(step.position, to, 10_000)).toMatchObject({ position: to, arrived: true });
  });
});

describe('short order ids', () => {
  it('uses the random end of a UUIDv7, so orders placed together differ', () => {
    const a = shortId('01a29a9f-f9c4-73bf-a11a-4ec6f49daa5e');
    const b = shortId('01a29a9f-fb1c-7630-a5a1-8b2dd8d83da1');
    expect(a).toBe('9DAA5E');
    expect(a).not.toBe(b);
  });
});
