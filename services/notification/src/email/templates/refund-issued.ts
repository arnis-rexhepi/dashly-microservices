import type { CancellationReason } from '@dashly/contracts';
import { firstName, formatMoney, shortOrderId } from '../format.js';
import {
  button,
  details,
  divider,
  eyebrow,
  heading,
  paragraph,
  renderLayout,
  renderText,
} from '../layout.js';
import { orderLink } from '../links.js';
import type { RenderedEmail, TemplateContext } from '../types.js';

export interface RefundIssuedData {
  orderId: string;
  customerName: string;
  /** Null when the order summary has not reached this service. */
  restaurantName: string | null;
  amount: number;
  currency: string;
  reason: CancellationReason;
}

// Plain words for why the order was called off, from the customer's point of view.
const REASONS: Record<CancellationReason, string> = {
  restaurant_rejected: 'The restaurant could not take your order this time.',
  restaurant_timeout:
    'The restaurant did not confirm your order in time, so we cancelled it for you.',
  no_courier_found: 'We could not find a courier to bring your order, so we cancelled it.',
  customer_cancelled: 'You cancelled the order.',
  payment_timeout: 'The payment was not completed in time.',
};

const FOOTER = 'You are receiving this email because a Dashly order of yours was refunded.';

/** Sent after `payment.refunded`: how much comes back and why. */
export function renderRefundIssued(data: RefundIssuedData, ctx: TemplateContext): RenderedEmail {
  const ref = shortOrderId(data.orderId);
  const amount = formatMoney(data.amount, data.currency);
  const link = orderLink(ctx.webUrl, data.orderId);
  const subject = `Your refund of ${amount} is on its way`;
  const greeting = `Hi ${firstName(data.customerName)},`;
  const intro = `${REASONS[data.reason]} We have refunded the full amount to the card you paid with.`;
  const timing =
    'Most banks show the money within 5 to 10 working days. You do not need to do anything.';
  const rows: [string, string][] = [
    ['Refunded', amount],
    ['Order', ref],
  ];
  if (data.restaurantName) rows.push(['Restaurant', data.restaurantName]);

  const html = renderLayout({
    title: subject,
    preheader: `${amount} is going back to your card.`,
    footerNote: FOOTER,
    body: [
      eyebrow(`Order ${ref}`),
      heading('Refund issued'),
      paragraph(greeting),
      paragraph(intro),
      paragraph(timing, { muted: true }),
      divider(),
      details(rows),
      button('View order', link),
    ].join('\n'),
  });

  const text = renderText(
    [
      `Refund issued for order ${ref}`,
      greeting,
      intro,
      timing,
      rows.map(([label, value]) => `${label}: ${value}`).join('\n'),
      `View order: ${link}`,
    ],
    FOOTER,
  );
  return { subject, html, text };
}
