import type { Role } from '@/lib/api/types';

/** Where each role lands after signing in. */
export const ROLE_HOME: Record<Role, string> = {
  customer: '/',
  restaurant: '/partner',
  courier: '/courier',
  admin: '/admin',
};

/** The area prefix each role may open. Customers use the public site. */
const ROLE_AREAS: { prefix: string; role: Role }[] = [
  { prefix: '/partner', role: 'restaurant' },
  { prefix: '/courier', role: 'courier' },
  { prefix: '/admin', role: 'admin' },
  { prefix: '/checkout', role: 'customer' },
  { prefix: '/orders', role: 'customer' },
];

function matchesPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

/** The role a path belongs to, or null for public pages. */
export function roleForPath(path: string): Role | null {
  return ROLE_AREAS.find((area) => matchesPrefix(path, area.prefix))?.role ?? null;
}

/**
 * Where to send someone right after sign-in. A `next` path is only honoured when it
 * is a same-site path the role may open, so a crafted link cannot bounce people
 * to another site or into an area that would just refuse them.
 */
export function homeAfterSignIn(role: Role, next: string | null | undefined): string {
  if (next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\')) {
    const areaRole = roleForPath(next.split('?')[0] ?? next);
    if (areaRole === role || (areaRole === null && role === 'customer')) return next;
  }
  return ROLE_HOME[role];
}

export const ROLE_LABEL: Record<Role, string> = {
  customer: 'Customer',
  restaurant: 'Restaurant partner',
  courier: 'Courier',
  admin: 'Operations',
};
