import { AppError } from '@dashly/node-kit';
import type { ServiceName } from '../config.js';

/** How each service is named in messages shown to users. */
const SERVICE_LABELS: Record<ServiceName, string> = {
  auth: 'sign-in',
  restaurant: 'restaurant',
  order: 'order',
  payment: 'payment',
  delivery: 'delivery',
  notification: 'live updates',
};

/** The 503 returned when an upstream service cannot be reached or does not answer in time. */
export function serviceUnavailable(service: ServiceName): AppError {
  return AppError.unavailable(
    `The ${SERVICE_LABELS[service]} service is not available right now. Please try again in a moment.`,
  );
}
