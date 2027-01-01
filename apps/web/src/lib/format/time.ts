/**
 * Every time in the UI is shown in Prishtina time, whatever the visitor's own
 * time zone is, because that is where the food and the couriers are.
 */
// Kosovo has no zone of its own in the time zone database. Tirana keeps exactly the
// same clock (Central European Time with EU summer time), so its zone is used.
export const CITY_TIME_ZONE = 'Europe/Tirane';

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: CITY_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const weekday = new Intl.DateTimeFormat('en-GB', { timeZone: CITY_TIME_ZONE, weekday: 'short' });

const dayMonth = new Intl.DateTimeFormat('en-GB', {
  timeZone: CITY_TIME_ZONE,
  day: 'numeric',
  month: 'short',
});

const calendarDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: CITY_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function toDate(value: string | Date): Date {
  return typeof value === 'string' ? new Date(value) : value;
}

/** "14:05" in Prishtina time. */
export function formatClock(value: string | Date): string {
  return clock.format(toDate(value));
}

/** True when both instants fall on the same calendar day in Prishtina. */
export function isSameCityDay(a: string | Date, b: string | Date): boolean {
  return calendarDay.format(toDate(a)) === calendarDay.format(toDate(b));
}

/** "Today, 14:05", "21 Dec, 14:05" — for order lists and history. */
export function formatDateTime(value: string | Date, now: Date = new Date()): string {
  const date = toDate(value);
  if (isSameCityDay(date, now)) return `Today, ${formatClock(date)}`;
  return `${dayMonth.format(date)}, ${formatClock(date)}`;
}

/**
 * When a closed restaurant opens next: "opens 10:00" today, otherwise
 * "opens Tue 10:00".
 */
export function formatOpensAt(nextOpensAt: string, now: Date = new Date()): string {
  const date = new Date(nextOpensAt);
  if (isSameCityDay(date, now)) return `opens ${formatClock(date)}`;
  return `opens ${weekday.format(date)} ${formatClock(date)}`;
}

/** Whole minutes from now until the given time, never below zero. */
export function minutesUntil(value: string | Date, now: number = Date.now()): number {
  return Math.max(0, Math.round((toDate(value).getTime() - now) / 60_000));
}

/**
 * A countdown such as "4:07" for the seconds left, or "0:00" once it passed.
 * From an hour up it switches to "1 h 05 min", because "65:00" is hard to read at a glance.
 */
export function formatCountdown(msLeft: number): string {
  const total = Math.max(0, Math.ceil(msLeft / 1000));
  if (total >= 3600) {
    const totalMinutes = Math.floor(total / 60);
    const hours = Math.floor(totalMinutes / 60);
    return `${hours} h ${(totalMinutes % 60).toString().padStart(2, '0')} min`;
  }
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

/** "in 12 min", "in 1 h 05 min", or "any minute now" for an arrival estimate. */
export function formatEta(value: string | Date, now: number = Date.now()): string {
  const minutes = minutesUntil(value, now);
  if (minutes <= 1) return 'any minute now';
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `in ${hours} h ${(minutes % 60).toString().padStart(2, '0')} min`;
}

/** Days in the order Kosovo uses them, Monday first (0 = Sunday, as in Date#getDay). */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

/** Day names for opening hours, indexed like the API: 0 = Sunday. */
export const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const weekdayIndex = new Intl.DateTimeFormat('en-US', {
  timeZone: CITY_TIME_ZONE,
  weekday: 'short',
});
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Day of the week in Prishtina, 0 = Sunday, matching the API's opening hours. */
export function cityWeekday(now: Date = new Date()): number {
  return WEEKDAY_SHORT.indexOf(weekdayIndex.format(now));
}

/**
 * The times a restaurant can pick for opening hours, every 30 minutes. Closing
 * times can also be 24:00, which with an opening time of 00:00 means open all day.
 */
export function halfHourTimes({
  endOfDay = false,
  keep,
}: { endOfDay?: boolean; keep?: string } = {}) {
  const times = Array.from(
    { length: 48 },
    (_, slot) => `${String(Math.floor(slot / 2)).padStart(2, '0')}:${slot % 2 ? '30' : '00'}`,
  );
  if (endOfDay) times.push('24:00');
  // A saved time off the half hour, like 09:15, stays in the list so opening the
  // form never changes it. "HH:MM" strings sort in time order.
  if (keep && !times.includes(keep)) times.push(keep);
  return times.sort();
}
