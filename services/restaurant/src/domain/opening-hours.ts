import { CITY_TIME_ZONE } from '@dashly/contracts';

/**
 * Opening hours rules. Times are local wall-clock times in the restaurant's city,
 * so "10:00" means 10:00 in Prishtina in both winter and summer time.
 *
 * - `day` 0 is Sunday, 6 is Saturday.
 * - A `close` earlier than (or equal to) `open` means the restaurant closes after
 *   midnight, on the next day.
 * - `00:00`–`24:00` means open all day.
 */

export interface OpeningHoursEntry {
  day: number;
  open: string;
  close: string;
}

export interface OpenStatus {
  isOpen: boolean;
  /** When the restaurant opens next, as an ISO timestamp. Null while open, or when it never opens. */
  nextOpensAt: string | null;
}

const MINUTES_PER_DAY = 24 * 60;
const MINUTES_PER_WEEK = 7 * MINUTES_PER_DAY;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$|^24:00$/;

/** True for "HH:MM" from 00:00 to 23:59, and for "24:00". */
export function isValidTime(value: string): boolean {
  return TIME.test(value);
}

/** Converts "HH:MM" to minutes after midnight ("24:00" is 1440). */
export function parseTime(value: string): number {
  if (!isValidTime(value)) throw new Error(`invalid time "${value}"`);
  const [hours, minutes] = value.split(':').map(Number) as [number, number];
  return hours * 60 + minutes;
}

/** One opening span in minutes since Sunday 00:00. `end` may pass the end of the week. */
interface Span {
  start: number;
  end: number;
}

function toSpans(hours: readonly OpeningHoursEntry[]): Span[] {
  return hours.map(({ day, open, close }) => {
    const start = day * MINUTES_PER_DAY + parseTime(open);
    let end = day * MINUTES_PER_DAY + parseTime(close);
    if (end <= start) end += MINUTES_PER_DAY;
    return { start, end };
  });
}

/** Whether the restaurant is open at `now`, and if not, when it opens next. */
export function getOpenStatus(
  hours: readonly OpeningHoursEntry[],
  now: Date,
  timeZone: string = CITY_TIME_ZONE,
): OpenStatus {
  const local = localParts(now, timeZone);
  const weekMinute = local.weekday * MINUTES_PER_DAY + local.minutes;
  const spans = toSpans(hours);

  // A Saturday-night span runs past the end of the week into Sunday morning,
  // so check the current minute shifted by one week as well.
  const isOpen = spans.some(
    (s) =>
      (weekMinute >= s.start && weekMinute < s.end) ||
      (weekMinute + MINUTES_PER_WEEK >= s.start && weekMinute + MINUTES_PER_WEEK < s.end),
  );
  if (isOpen || spans.length === 0) return { isOpen, nextOpensAt: null };

  // Minutes of local wall-clock time until each opening, wrapping around the week.
  const wait = Math.min(
    ...spans.map((s) => (s.start - weekMinute + MINUTES_PER_WEEK) % MINUTES_PER_WEEK),
  );
  const target = local.minutes + wait;
  const opensAt = zonedTimeToUtc(
    {
      year: local.year,
      month: local.month,
      day: local.day + Math.floor(target / MINUTES_PER_DAY),
      minutes: target % MINUTES_PER_DAY,
    },
    timeZone,
  );
  return { isOpen: false, nextOpensAt: opensAt.toISOString() };
}

interface LocalParts {
  year: number;
  month: number;
  day: number;
  weekday: number;
  minutes: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** The local calendar date and time of an instant in a time zone. */
function localParts(instant: Date, timeZone: string): LocalParts {
  const parts: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(instant)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  const year = parts.year ?? 0;
  const month = parts.month ?? 1;
  const day = parts.day ?? 1;
  return {
    year,
    month,
    day,
    weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
    minutes: (parts.hour ?? 0) * 60 + (parts.minute ?? 0),
  };
}

/** Minutes the zone is ahead of UTC at an instant (+60 for Prishtina in winter, +120 in summer). */
function offsetMinutes(instant: Date, timeZone: string): number {
  const p = localParts(instant, timeZone);
  const seconds = instant.getUTCSeconds();
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, 0, p.minutes, seconds);
  return Math.round((asUtc - instant.getTime() + instant.getUTCMilliseconds()) / 60_000);
}

/**
 * Turns a local wall-clock time into an instant. `day` may overflow the month
 * (Date.UTC normalises it). A time skipped by the spring DST change (02:30 on that
 * Sunday) comes out one hour later, which is when the restaurant actually opens.
 */
export function zonedTimeToUtc(
  local: { year: number; month: number; day: number; minutes: number },
  timeZone: string,
): Date {
  const wall = Date.UTC(local.year, local.month - 1, local.day, 0, local.minutes);
  const firstGuess = wall - offsetMinutes(new Date(wall), timeZone) * 60_000;
  const offset = offsetMinutes(new Date(firstGuess), timeZone);
  return new Date(wall - offset * 60_000);
}
