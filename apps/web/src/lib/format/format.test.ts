import { describe, expect, it } from 'vitest';
import { formatDistance, formatMoney, hasCents, toMajor, toMinor } from './money';
import {
  cityWeekday,
  formatClock,
  formatCountdown,
  formatDateTime,
  formatEta,
  formatOpensAt,
  halfHourTimes,
  minutesUntil,
} from './time';

describe('formatMoney', () => {
  it('shows euros with the sign in front and two decimals', () => {
    expect(formatMoney(1450)).toBe('€14.50');
    expect(formatMoney(400)).toBe('€4.00');
    expect(formatMoney(123456)).toBe('€1,234.56');
    expect(formatMoney(0)).toBe('€0.00');
  });

  it('converts between euros and cents without floating point drift', () => {
    expect(toMinor(4.5)).toBe(450);
    expect(toMinor(19.99)).toBe(1999);
    expect(toMinor(0.1 + 0.2)).toBe(30);
    expect(toMajor(150)).toBe(1.5);
  });

  it('accepts amounts with at most two decimals', () => {
    expect(hasCents(4.5)).toBe(true);
    expect(hasCents(19.99)).toBe(true);
    expect(hasCents(0.1 + 0.2)).toBe(true);
    expect(hasCents(4.505)).toBe(false);
  });

  it('formats distances in metres and kilometres', () => {
    expect(formatDistance(843)).toBe('840\u00A0m');
    expect(formatDistance(2350)).toBe('2.4\u00A0km');
  });
});

describe('Prishtina time formatting', () => {
  it('shows clock times in Prishtina, not the machine time zone', () => {
    // 12:05 UTC in December is 13:05 in Prishtina (CET).
    expect(formatClock('2026-12-21T12:05:00.000Z')).toBe('13:05');
    // In July Prishtina is on summer time (CEST, UTC+2).
    expect(formatClock('2026-07-01T12:05:00.000Z')).toBe('14:05');
  });

  it('labels today and other days differently', () => {
    const now = new Date('2026-12-21T18:00:00.000Z');
    expect(formatDateTime('2026-12-21T12:05:00.000Z', now)).toBe('Today, 13:05');
    expect(formatDateTime('2026-12-19T12:05:00.000Z', now)).toBe('19 Dec, 13:05');
  });

  it('says when a closed restaurant opens', () => {
    const now = new Date('2026-12-21T06:00:00.000Z'); // Monday 07:00 in Prishtina
    expect(formatOpensAt('2026-12-21T09:00:00.000Z', now)).toBe('opens 10:00');
    expect(formatOpensAt('2026-12-22T09:00:00.000Z', now)).toBe('opens Tue 10:00');
  });

  it('uses the Prishtina weekday around midnight', () => {
    // 23:30 UTC on Sunday is already Monday 00:30 in Prishtina.
    expect(cityWeekday(new Date('2026-12-20T23:30:00.000Z'))).toBe(1);
  });

  it('formats countdowns and arrival estimates', () => {
    expect(formatCountdown(247_000)).toBe('4:07');
    expect(formatCountdown(-5_000)).toBe('0:00');
    expect(formatCountdown(3_599_000)).toBe('59:59');
    expect(formatCountdown(3_900_000)).toBe('1 h 05 min');
    expect(formatCountdown(162_000_000)).toBe('45 h 00 min');
    const now = Date.parse('2026-12-21T12:00:00.000Z');
    expect(minutesUntil('2026-12-21T12:12:00.000Z', now)).toBe(12);
    expect(formatEta('2026-12-21T12:12:00.000Z', now)).toBe('in 12 min');
    expect(formatEta('2026-12-21T12:00:30.000Z', now)).toBe('any minute now');
    expect(formatEta('2026-12-21T13:05:00.000Z', now)).toBe('in 1 h 05 min');
  });
});

describe('halfHourTimes', () => {
  it('lists every half hour of the day', () => {
    const times = halfHourTimes();
    expect(times).toHaveLength(48);
    expect(times.slice(0, 3)).toEqual(['00:00', '00:30', '01:00']);
    expect(times.at(-1)).toBe('23:30');
  });

  it('adds 24:00 for closing times', () => {
    expect(halfHourTimes({ endOfDay: true }).at(-1)).toBe('24:00');
  });

  it('keeps a saved time that is not on the half hour, in order', () => {
    const times = halfHourTimes({ keep: '09:15' });
    expect(times).toHaveLength(49);
    expect(times.slice(18, 21)).toEqual(['09:00', '09:15', '09:30']);
    expect(halfHourTimes({ keep: '09:30' })).toHaveLength(48);
  });
});
