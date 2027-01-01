import { SESSION_HINT_COOKIE } from './constants';

/**
 * The refresh cookie uses `Path=/api/auth`, so the browser never sends it to page
 * routes like /partner. To let the edge proxy redirect signed-out visitors, the
 * web server mirrors its lifetime in a small `dashly_session=1` hint cookie on `/`.
 * The hint proves nothing: it only decides whether to show the sign-in page early.
 * Every real permission check still happens in the services.
 */

const REFRESH_COOKIE = 'dashly_refresh';
const DEFAULT_MAX_AGE = 60 * 60 * 24 * 30;

interface ParsedCookie {
  name: string;
  value: string;
  maxAge: number | null;
  expires: Date | null;
  secure: boolean;
}

function parseSetCookie(header: string): ParsedCookie {
  const [pair = '', ...attributes] = header.split(';');
  const separator = pair.indexOf('=');
  const cookie: ParsedCookie = {
    name: pair.slice(0, separator).trim(),
    value: pair.slice(separator + 1).trim(),
    maxAge: null,
    expires: null,
    secure: false,
  };
  for (const attribute of attributes) {
    const [rawKey = '', ...rest] = attribute.split('=');
    const key = rawKey.trim().toLowerCase();
    const value = rest.join('=').trim();
    if (key === 'max-age') cookie.maxAge = Number.parseInt(value, 10);
    else if (key === 'expires') cookie.expires = new Date(value);
    else if (key === 'secure') cookie.secure = true;
  }
  return cookie;
}

function hintCookie(maxAge: number, secure: boolean): string {
  const parts = [
    `${SESSION_HINT_COOKIE}=${maxAge > 0 ? '1' : ''}`,
    'Path=/',
    `Max-Age=${maxAge}`,
    'SameSite=Lax',
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

/**
 * Works out the hint cookie to send with an auth response, or null to leave it
 * alone. `endpoint` is the last part of the path, such as "login" or "refresh".
 */
export function sessionHintFor(
  endpoint: string,
  status: number,
  setCookies: string[],
  now: Date = new Date(),
): string | null {
  const refresh = setCookies.map(parseSetCookie).find((cookie) => cookie.name === REFRESH_COOKIE);

  if (refresh) {
    const expired =
      refresh.value === '' ||
      (refresh.maxAge !== null && refresh.maxAge <= 0) ||
      (refresh.maxAge === null && refresh.expires !== null && refresh.expires <= now);
    if (expired) return hintCookie(0, refresh.secure);
    const maxAge =
      refresh.maxAge ??
      (refresh.expires
        ? Math.round((refresh.expires.getTime() - now.getTime()) / 1000)
        : DEFAULT_MAX_AGE);
    return hintCookie(maxAge, refresh.secure);
  }

  // A failed refresh means the session is gone; logout always ends it.
  if ((endpoint === 'refresh' && status === 401) || endpoint === 'logout')
    return hintCookie(0, false);
  return null;
}
