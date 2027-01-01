import { describe, expect, it } from 'vitest';
import { KeyedThrottle, TokenBucket } from '../../src/live/throttle.js';

describe('KeyedThrottle', () => {
  it('lets one update per key through each interval', () => {
    const throttle = new KeyedThrottle(2_000);
    expect(throttle.allow('courier-a', 0)).toBe(true);
    expect(throttle.allow('courier-a', 500)).toBe(false);
    expect(throttle.allow('courier-a', 1_999)).toBe(false);
    expect(throttle.allow('courier-a', 2_000)).toBe(true);
    expect(throttle.allow('courier-a', 2_100)).toBe(false);
  });

  it('throttles each key on its own', () => {
    const throttle = new KeyedThrottle(2_000);
    expect(throttle.allow('courier-a', 0)).toBe(true);
    expect(throttle.allow('courier-b', 100)).toBe(true);
    expect(throttle.allow('courier-a', 100)).toBe(false);
  });

  it('forgets quiet keys when pruned', () => {
    const throttle = new KeyedThrottle(2_000, 60_000);
    throttle.allow('courier-a', 0);
    throttle.allow('courier-b', 50_000);
    throttle.prune(60_000);
    expect(throttle.size).toBe(1);
  });
});

describe('TokenBucket', () => {
  it('allows a burst, then refills over time', () => {
    const bucket = new TokenBucket(3, 1, 0);
    expect([bucket.take(0), bucket.take(0), bucket.take(0)]).toEqual([true, true, true]);
    expect(bucket.take(0)).toBe(false);
    expect(bucket.take(500)).toBe(false);
    expect(bucket.take(1_000)).toBe(true);
  });

  it('never holds more than its capacity', () => {
    const bucket = new TokenBucket(2, 10, 0);
    bucket.take(0);
    expect([bucket.take(60_000), bucket.take(60_000), bucket.take(60_000)]).toEqual([
      true,
      true,
      false,
    ]);
  });
});
