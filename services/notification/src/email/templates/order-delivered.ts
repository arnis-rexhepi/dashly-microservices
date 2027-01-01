import { firstName, formatDayAndTime, shortOrderId } from '../format.js';
import {
  button,
  divider,
  eyebrow,
  heading,
  orderLinesText,
  orderTable,
  paragraph,
  renderLayout,
  renderText,
  type EmailOrderLine,
} from '../layout.js';
import { orderLink } from '../links.js';
import type { RenderedEmail, TemplateContext } from '../types.js';

export interface OrderDeliveredData {
  orderId: string;
  customerName: string;
  restaurantName: string;
  items: readonly EmailOrderLine[];
  total: number;
  currency: string;
  deliveredAt: string;
}

const FOOTER = 'You are receiving this email because you placed an order on Dashly.';

/** Sent after `delivery.delivered`: a short thank-you with the receipt. */
export function renderOrderDelivered(
  data: OrderDeliveredData,
  ctx: TemplateContext,
): RenderedEmail {
  const ref = shortOrderId(data.orderId);
  const when = formatDayAndTime(data.deliveredAt);
  const subject = `Delivered: your order from ${data.restaurantName}`;
  const intro = `Enjoy your meal, ${firstName(data.customerName)}. Your order from ${data.restaurantName} was delivered on ${when}.`;
  const outro = 'Thank you for ordering with Dashly. We hope it was worth the wait.';
  const link = orderLink(ctx.webUrl, data.orderId);

  const html = renderLayout({
    title: subject,
    preheader: `Delivered on ${when}. Enjoy your meal.`,
    footerNote: FOOTER,
    body: [
      eyebrow(`Order ${ref}`),
      heading('Your order has arrived'),
      paragraph(intro),
      orderTable(data.items, data.total, data.currency),
      divider(),
      paragraph(outro, { muted: true }),
      button('View order', link),
    ].join('\n'),
  });

  const text = renderText(
    [
      `Order ${ref} delivered`,
      intro,
      orderLinesText(data.items, data.total, data.currency),
      outro,
      `Order details: ${link}`,
    ],
    FOOTER,
  );
  return { subject, html, text };
}
