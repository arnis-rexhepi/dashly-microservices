import { describe, expect, it } from 'vitest';
import type { OpeningHours } from '@/lib/api/types';
import { hoursFor, PRICE_LEVELS, todayHoursLabel } from '@/lib/restaurants';

const MONDAY = 1;

describe('opening hours text', () => {
  it('shows a closing time of 00:00 as midnight', () => {
    const hours: OpeningHours[] = [{ day: MONDAY, open: '09:00', close: '00:00' }];
    expect(hoursFor(hours, MONDAY)).toBe('09:00–midnight');
    expect(todayHoursLabel(hours, MONDAY)).toBe('Today 09:00–midnight');
  });

  it('names a kitchen that never closes', () => {
    const hours: OpeningHours[] = [{ day: MONDAY, open: '00:00', close: '24:00' }];
    expect(todayHoursLabel(hours, MONDAY)).toBe('Open 24 hours');
  });

  it('says closed today instead of showing an empty time', () => {
    expect(todayHoursLabel([], MONDAY)).toBe('Closed today');
  });

  it('lists split shifts in order', () => {
    const hours: OpeningHours[] = [
      { day: MONDAY, open: '11:00', close: '15:00' },
      { day: MONDAY, open: '18:00', close: '23:00' },
    ];
    expect(hoursFor(hours, MONDAY)).toBe('11:00–15:00, 18:00–23:00');
  });
});

describe('price levels', () => {
  it('uses one to three euro signs', () => {
    expect([1, 2, 3].map((level) => PRICE_LEVELS[level as 1 | 2 | 3].symbol)).toEqual([
      '€',
      '€€',
      '€€€',
    ]);
  });
});
