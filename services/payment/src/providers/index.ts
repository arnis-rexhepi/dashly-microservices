import type { Logger } from '@dashly/node-kit';
import { FakeProvider } from './fake.js';
import { StripeProvider } from './stripe.js';
import type { PaymentProvider } from './types.js';

/** Picks Stripe when a test key is configured, otherwise the in-process fake provider. */
export function createProvider(
  stripeSecretKey: string | undefined,
  logger: Logger,
): PaymentProvider {
  if (stripeSecretKey) {
    logger.info('payments go through Stripe (test mode)');
    return new StripeProvider(stripeSecretKey);
  }
  logger.info('no STRIPE_SECRET_KEY set, using the fake payment provider');
  return new FakeProvider();
}
