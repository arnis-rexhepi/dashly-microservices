import { describe, expect, it } from 'vitest';
import {
  getOpenStatus,
  isValidTime,
  parseTime,
  type OpeningHoursEntry,
} from '../src/domain/opening-hours.js';

const week = (open: string, close: string, days = [0, 1, 2, 3, 4, 5, 6]): OpeningHoursEntry[] =>
  days.map((day) => ({ day, open, close }));

// 2026-12-21 is a Monday; Prishtina is UTC+1 in winter.
const monday = (time: string) => new Date(`2026-12-21T${time}:00+01:00`);

describe('parseTime', () => {
  it('reads HH:MM and the end of day', () => {
    expect(parseTime('00:00')).toBe(0);
    expect(parseTime('10:30')).toBe(630);
    expect(parseTime('24:00')).toBe(1440);
  });

  it('rejects malformed times', () => {
    expect(isValidTime('24:30')).toBe(false);
    expect(isValidTime('7:00')).toBe(false);
    expect(() => parseTime('25:00')).toThrow();
  });
});

describe('getOpenStatus', () => {
  const daytime = week('10:00', '22:00');

  it('is open inside the hours', () => {
    expect(getOpenStatus(daytime, monday('12:00'))).toEqual({ isOpen: true, nextOpensAt: null });
  });

  it('opens exactly at `open` and closes exactly at `close`', () => {
    expect(getOpenStatus(daytime, monday('10:00')).isOpen).toBe(true);
    expect(getOpenStatus(daytime, monday('22:00')).isOpen).toBe(false);
  });

  it('gives the next opening time when closed', () => {
    expect(getOpenStatus(daytime, monday('08:15'))).toEqual({
      isOpen: false,
      nextOpensAt: '2026-12-21T09:00:00.000Z',
    });
    expect(getOpenStatus(daytime, monday('23:00')).nextOpensAt).toBe('2026-12-22T09:00:00.000Z');
  });

  it('keeps an overnight range open after midnight', () => {
    const nights: OpeningHoursEntry[] = [{ day: 5, open: '20:00', close: '02:00' }];
    // Saturday 2026-12-26, 01:30 and 02:00 in Prishtina.
    expect(getOpenStatus(nights, new Date('2026-12-26T01:30:00+01:00')).isOpen).toBe(true);
    expect(getOpenStatus(nights, new Date('2026-12-26T02:00:00+01:00')).isOpen).toBe(false);
    // Thursday evening: the next opening is Friday 20:00.
    expect(getOpenStatus(nights, new Date('2026-12-24T21:00:00+01:00')).nextOpensAt).toBe(
      '2026-12-25T19:00:00.000Z',
    );
  });

  it('carries a Saturday-night range into Sunday morning across the week boundary', () => {
    const saturday: OpeningHoursEntry[] = [{ day: 6, open: '22:00', close: '03:00' }];
    expect(getOpenStatus(saturday, new Date('2026-12-27T01:00:00+01:00')).isOpen).toBe(true);
    expect(getOpenStatus(saturday, new Date('2026-12-27T03:30:00+01:00')).isOpen).toBe(false);
  });

  it('treats a close of 00:00 as midnight', () => {
    const untilMidnight = week('10:00', '00:00');
    expect(getOpenStatus(untilMidnight, monday('23:59')).isOpen).toBe(true);
    expect(getOpenStatus(untilMidnight, new Date('2026-12-22T00:00:00+01:00')).isOpen).toBe(false);
  });

  it('is always open with 00:00–24:00 every day, including at midnight', () => {
    const allDay = week('00:00', '24:00');
    for (const time of ['00:00', '00:01', '12:00', '23:59']) {
      expect(getOpenStatus(allDay, monday(time))).toEqual({ isOpen: true, nextOpensAt: null });
    }
  });

  it('skips closed days', () => {
    const weekdays = week('10:00', '18:00', [1, 2, 3, 4, 5]);
    // Saturday noon: next opening is Monday 10:00.
    expect(getOpenStatus(weekdays, new Date('2026-12-26T12:00:00+01:00'))).toEqual({
      isOpen: false,
      nextOpensAt: '2026-12-28T09:00:00.000Z',
    });
  });

  it('never opens without hours', () => {
    expect(getOpenStatus([], monday('12:00'))).toEqual({ isOpen: false, nextOpensAt: null });
  });

  describe('daylight saving time', () => {
    // Clocks go forward on Sunday 2027-03-28 at 02:00 and back on Sunday 2026-10-25 at 03:00.
    it('finds the next opening after clocks go forward', () => {
      const sunday: OpeningHoursEntry[] = [{ day: 0, open: '10:00', close: '22:00' }];
      // Saturday 23:00 in winter time; Sunday 10:00 is already summer time (UTC+2).
      expect(getOpenStatus(sunday, new Date('2027-03-27T23:00:00+01:00')).nextOpensAt).toBe(
        '2027-03-28T08:00:00.000Z',
      );
    });

    it('moves an opening time that does not exist on that day to the first real minute after it', () => {
      const sunday: OpeningHoursEntry[] = [{ day: 0, open: '02:30', close: '10:00' }];
      // 02:30 is skipped that night; the clock shows 03:30 at 01:30 UTC.
      expect(getOpenStatus(sunday, new Date('2027-03-27T23:00:00+01:00')).nextOpensAt).toBe(
        '2027-03-28T01:30:00.000Z',
      );
    });

    it('keeps an overnight range open through the spring change', () => {
      const saturday: OpeningHoursEntry[] = [{ day: 6, open: '20:00', close: '04:00' }];
      expect(getOpenStatus(saturday, new Date('2027-03-28T01:15:00Z')).isOpen).toBe(true); // 03:15 local
      expect(getOpenStatus(saturday, new Date('2027-03-28T02:05:00Z')).isOpen).toBe(false); // 04:05 local
    });

    it('finds the next opening after clocks go back', () => {
      const sunday: OpeningHoursEntry[] = [{ day: 0, open: '10:00', close: '22:00' }];
      // Saturday 23:00 in summer time; Sunday 10:00 is winter time (UTC+1).
      expect(getOpenStatus(sunday, new Date('2026-10-24T23:00:00+02:00')).nextOpensAt).toBe(
        '2026-10-25T09:00:00.000Z',
      );
    });
  });
});
