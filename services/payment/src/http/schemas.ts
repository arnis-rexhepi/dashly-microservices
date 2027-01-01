import { z } from 'zod';
import { PAYMENT_STATUSES, PROVIDER_NAMES } from '../domain/payment-rules.js';

export { bearerAuth, errorResponseSchema as errorSchema } from '@dashly/node-kit';

const status = z.enum(PAYMENT_STATUSES);
const provider = z.enum(PROVIDER_NAMES);
const minorAmount = z
  .int()
  .nonnegative()
  .describe('Money in minor units, for example cents for EUR');

export const orderParams = z.object({ orderId: z.uuid() });

export const paymentViewSchema = z.object({
  id: z.uuid(),
  orderId: z.uuid(),
  status,
  amount: minorAmount,
  currency: z.string().length(3),
  provider,
  clientSecret: z.string().optional().describe('Only while the payment is still open'),
  publishableKey: z
    .string()
    .optional()
    .describe('Stripe publishable key, only with the Stripe provider'),
});

export const confirmBody = z
  .object({
    outcome: z
      .enum(['success', 'decline'])
      .optional()
      .describe(
        'Required with the fake provider: how the test payment should end. Ignored with Stripe.',
      ),
  })
  // Fastify hands over null when the request has no body, which is normal with Stripe.
  .nullish();

export const adminListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: status.optional(),
});

export const adminPaymentSchema = z.object({
  id: z.uuid(),
  orderId: z.uuid(),
  customerId: z.uuid(),
  status,
  amount: minorAmount,
  refundedAmount: minorAmount,
  currency: z.string().length(3),
  provider,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const adminListSchema = z.object({
  items: z.array(adminPaymentSchema),
  page: z.int(),
  pageSize: z.int(),
  total: z.int(),
});
