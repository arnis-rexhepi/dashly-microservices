import type { AuthUser } from '@dashly/node-kit';

interface Owned {
  customerId: string;
}

/** The order's customer and admins may see a payment. */
export function canViewPayment(user: AuthUser, payment: Owned): boolean {
  return user.role === 'admin' || (user.role === 'customer' && user.id === payment.customerId);
}

/** Only the order's own customer may pay for it. */
export function canPayPayment(user: AuthUser, payment: Owned): boolean {
  return user.role === 'customer' && user.id === payment.customerId;
}
