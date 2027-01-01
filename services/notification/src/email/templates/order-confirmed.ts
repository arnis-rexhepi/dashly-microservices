import { firstName, formatMoney, shortOrderId } from '../format.js';
import {
  button,
  details,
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

export interface OrderConfirmedData {
  orderId: string;
  customerName: string;
  restaurantName: string;
  items: readonly EmailOrderLine[];
  total: number;
  currency: string;
  deliveryAddress: string;
}

const FOOTER = 'You are receiving this email because you placed an order on Dashly.';

/** Sent after `order.paid`: the receipt, with every item and the total paid. */
export function renderOrderConfirmed(
  data: OrderConfirmedData,
  ctx: TemplateContext,
): RenderedEmail {
  const ref = shortOrderId(data.orderId);
  const link = orderLink(ctx.webUrl, data.orderId);
  const subject = `Your order from ${data.restaurantName} is confirmed`;
  const intro = `Thanks, ${firstName(data.customerName)}. We have your payment and ${data.restaurantName} has your order. You will see every step live, from the kitchen to your door.`;

  const html = renderLayout({
    title: subject,
    preheader: `${formatMoney(data.total, data.currency)} paid. We will let you know when ${data.restaurantName} starts cooking.`,
    footerNote: FOOTER,
    body: [
      eyebrow(`Order ${ref}`),
      heading('Order confirmed'),
      paragraph(intro),
      button('Track your order', link),
      divider(),
      orderTable(data.items, data.total, data.currency, 'Total paid'),
      divider(),
      details([
        ['Restaurant', data.restaurantName],
        ['Deliver to', data.deliveryAddress],
      ]),
    ].join('\n'),
  });

  const text = renderText(
    [
      `Order ${ref} confirmed`,
      intro,
      orderLinesText(data.items, data.total, data.currency, 'Total paid'),
      `Restaurant: ${data.restaurantName}\nDeliver to: ${data.deliveryAddress}`,
      `Track your order: ${link}`,
    ],
    FOOTER,
  );
  return { subject, html, text };
}
