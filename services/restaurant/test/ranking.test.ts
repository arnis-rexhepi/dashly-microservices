import { describe, expect, it } from 'vitest';
import { distanceMeters } from '../src/domain/geo.js';
import {
  estimatedDeliveryMinutes,
  ratingScore,
  sortRestaurants,
  type Rankable,
} from '../src/domain/ranking.js';
import { cuisineName, foldText, slugify, toPrefixTsQuery } from '../src/domain/text.js';

const restaurant = (name: string, fields: Partial<Rankable> = {}): Rankable => ({
  name,
  isOpen: true,
  rating: 4.5,
  ratingCount: 100,
  prepTimeMinutes: 20,
  ...fields,
});

const names = (list: Rankable[]) => list.map((r) => r.name);

describe('ratingScore', () => {
  it('trusts many ratings more than a few perfect ones', () => {
    expect(ratingScore(4.8, 2000)).toBeGreaterThan(ratingScore(5, 3));
  });

  it('pulls an unrated restaurant to the platform average', () => {
    expect(ratingScore(0, 0)).toBeCloseTo(4.2);
  });
});

describe('sortRestaurants', () => {
  it('recommended: open first, then rating score', () => {
    const list = [
      restaurant('Closed star', { isOpen: false, rating: 5, ratingCount: 5000 }),
      restaurant('New and perfect', { rating: 5, ratingCount: 2 }),
      restaurant('Loved', { rating: 4.8, ratingCount: 1800 }),
    ];
    expect(names(sortRestaurants(list, 'recommended'))).toEqual([
      'Loved',
      'New and perfect',
      'Closed star',
    ]);
  });

  it('recommended: a better search match beats a better rating', () => {
    const list = [
      restaurant('Weak match', { relevance: 0.1, rating: 4.9 }),
      restaurant('Strong match', { relevance: 0.9 }),
    ];
    expect(names(sortRestaurants(list, 'recommended'))).toEqual(['Strong match', 'Weak match']);
  });

  it('rating: highest rating, more ratings breaking ties', () => {
    const list = [
      restaurant('A', { rating: 4.6 }),
      restaurant('B', { rating: 4.9, ratingCount: 10 }),
      restaurant('C', { rating: 4.9, ratingCount: 900 }),
    ];
    expect(names(sortRestaurants(list, 'rating'))).toEqual(['C', 'B', 'A']);
  });

  it('delivery_time: preparation plus the ride', () => {
    const list = [
      restaurant('Quick kitchen, far away', { prepTimeMinutes: 10, distanceMeters: 6000 }),
      restaurant('Slow kitchen, next door', { prepTimeMinutes: 20, distanceMeters: 300 }),
    ];
    expect(names(sortRestaurants(list, 'delivery_time'))).toEqual([
      'Slow kitchen, next door',
      'Quick kitchen, far away',
    ]);
  });

  it('distance: nearest first', () => {
    const list = [
      restaurant('Far', { distanceMeters: 3000 }),
      restaurant('Near', { distanceMeters: 200 }),
    ];
    expect(names(sortRestaurants(list, 'distance'))).toEqual(['Near', 'Far']);
  });

  it('breaks full ties by name so pages are stable', () => {
    expect(names(sortRestaurants([restaurant('Bravo'), restaurant('Alfa')], 'rating'))).toEqual([
      'Alfa',
      'Bravo',
    ]);
  });

  it('does not change the input', () => {
    const list = [restaurant('B'), restaurant('A')];
    sortRestaurants(list, 'rating');
    expect(names(list)).toEqual(['B', 'A']);
  });
});

describe('estimatedDeliveryMinutes', () => {
  it('is the preparation time without a distance', () => {
    expect(estimatedDeliveryMinutes(25)).toBe(25);
  });

  it('adds about three minutes per kilometre', () => {
    expect(estimatedDeliveryMinutes(25, 3000)).toBe(34);
  });
});

describe('distanceMeters', () => {
  it('measures Rr. Garibaldi to Dardania (about 1.4 km)', () => {
    const distance = distanceMeters({ lat: 42.6608, lng: 21.1641 }, { lat: 42.6493, lng: 21.1585 });
    expect(distance).toBeGreaterThan(1300);
    expect(distance).toBeLessThan(1450);
  });
});

describe('text helpers', () => {
  it('folds accented letters so searches work without them', () => {
    expect(foldText('Ëmbëlsira Çaj Tavë')).toBe('embelsira caj tave');
  });

  it('builds a safe prefix query from any input', () => {
    expect(toPrefixTsQuery('Piz & byrek!')).toBe('piz:* & byrek:*');
    expect(toPrefixTsQuery("'); DROP TABLE --")).toBe('drop:* & table:*');
    expect(toPrefixTsQuery('  !!  ')).toBeNull();
  });

  it('makes slugs', () => {
    expect(slugify('Ëmbëlsira Dea')).toBe('embelsira-dea');
    // "đ" has no accent to strip, so it is mapped to "dj" by hand.
    expect(slugify('  Đorđe & Co.  ')).toBe('djordje-co');
    expect(slugify('!!!')).toBe('restaurant');
  });

  it('names cuisines', () => {
    expect(cuisineName('middle-eastern')).toBe('Middle Eastern');
    expect(cuisineName('bbq')).toBe('BBQ');
  });
});
