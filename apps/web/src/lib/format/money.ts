/**
 * Money arrives from the API in minor units (cents for EUR: 450 = €4.50).
 * Prices are always shown with two decimals, the way menus in Prishtina print them.
 */
const formatters = new Map<string, Intl.NumberFormat>();

function formatterFor(currency: string): Intl.NumberFormat {
  let formatter = formatters.get(currency);
  if (!formatter) {
    // en-IE puts the euro sign in front with a dot for decimals: €1,234.50.
    formatter = new Intl.NumberFormat('en-IE', { style: 'currency', currency });
    formatters.set(currency, formatter);
  }
  return formatter;
}

/** Formats an amount in minor units, for example `formatMoney(1450)` gives "€14.50". */
export function formatMoney(minor: number, currency = 'EUR'): string {
  return formatterFor(currency).format(minor / 100);
}

/** Turns an amount typed by a person, like 4.5, into minor units for the API. */
export function toMinor(major: number): number {
  return Math.round(major * 100);
}

/** Turns minor units into a decimal amount for form fields. */
export function toMajor(minor: number): number {
  return minor / 100;
}

/** Formats a distance in metres as "850 m" or "2.4 km". */
export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters / 10) * 10}\u00A0m`;
  return `${(meters / 1000).toLocaleString('en-GB', { maximumFractionDigits: 1 })}\u00A0km`;
}

/** True when an amount typed in a form has no more than two decimals, like 4.5 or 12.99. */
export function hasCents(major: number): boolean {
  return Math.abs(major * 100 - Math.round(major * 100)) < 1e-6;
}
