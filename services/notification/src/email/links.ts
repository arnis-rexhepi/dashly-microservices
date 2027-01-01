import type { UserRole } from '@dashly/contracts';

/** Joins the public web address and a path without doubling or dropping slashes. */
export function webLink(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

/** The order's tracking page. */
export function orderLink(baseUrl: string, orderId: string): string {
  return webLink(baseUrl, `/orders/${orderId}`);
}

/** Where each kind of account starts in the web app. */
export function homeLink(baseUrl: string, role: UserRole): string {
  const paths: Record<UserRole, string> = {
    customer: '/',
    restaurant: '/partner',
    courier: '/courier',
    admin: '/admin',
  };
  return webLink(baseUrl, paths[role]);
}
