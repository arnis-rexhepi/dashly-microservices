import { CITY_TIME_ZONE } from '@dashly/contracts';

// Building a number formatter is slow, so keep one per currency and reuse it.
const moneyFormatters = new Map<string, Intl.NumberFormat>();

function moneyFormatter(currency: string): Intl.NumberFormat {
  let formatter = moneyFormatters.get(currency);
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-IE', { style: 'currency', currency });
    moneyFormatters.set(currency, formatter);
  }
  return formatter;
}

// Every time in an email is Prishtina time, where the food and the couriers are.
const dayAndTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: CITY_TIME_ZONE,
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/**
 * Formats money given in minor units the same way as the web app, for example
 * `formatMoney(1450, 'EUR')` gives "€14.50". Always shows two decimals.
 */
export function formatMoney(minor: number, currency: string): string {
  return moneyFormatter(currency).format(minor / 100);
}

/** "21 December at 13:31" in Prishtina time. */
export function formatDayAndTime(iso: string): string {
  return dayAndTime.format(new Date(iso));
}

/**
 * The short order reference people see in the app: the last six characters of the
 * id, uppercased. Ids are UUIDv7, so the first characters are a timestamp and would
 * repeat across orders placed together.
 */
export function shortOrderId(orderId: string): string {
  return orderId.replaceAll('-', '').slice(-6).toUpperCase();
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escapes text before it goes into HTML, so a name like `<b>` cannot change the email. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

/** First word of a name, for a friendly greeting; falls back to "there". */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || 'there';
}
