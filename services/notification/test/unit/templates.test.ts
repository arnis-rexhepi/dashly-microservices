import { describe, expect, it } from 'vitest';
import {
  renderOrderConfirmed,
  renderOrderDelivered,
  renderRefundIssued,
  renderWelcome,
} from '../../src/email/templates/index.js';
import { BRAND } from '../../src/email/layout.js';
import type { RenderedEmail } from '../../src/email/types.js';
import { IDS } from '../helpers.js';

const ctx = { webUrl: 'https://dashly.example/' };
const items = [
  { name: 'Qebapa, 10 pieces', quantity: 2, unitPrice: 400 },
  { name: 'Pite with spinach', quantity: 1, unitPrice: 350 },
];

/** Checks the parts every email must have, whatever the template. */
function expectWellFormed(email: RenderedEmail) {
  expect(email.subject.length).toBeGreaterThan(5);
  expect(email.html.startsWith('<!DOCTYPE html>')).toBe(true);
  expect(email.html).toContain(BRAND.page);
  expect(email.html).toContain('Dashly');
  expect(email.text).not.toMatch(/<[a-z]/i);
  expect(email.text).toContain('Dashly');
}

describe('welcome email', () => {
  it('greets by first name and links to the right place for the role', () => {
    const customer = renderWelcome({ name: 'Arta Krasniqi', role: 'customer' }, ctx);
    expectWellFormed(customer);
    expect(customer.subject).toBe('Welcome to Dashly');
    expect(customer.html).toContain('Welcome to Dashly, Arta');
    expect(customer.html).toContain('href="https://dashly.example/"');

    const courier = renderWelcome({ name: 'Arben Berisha', role: 'courier' }, ctx);
    expect(courier.html).toContain('href="https://dashly.example/courier"');
    expect(courier.text).toContain('https://dashly.example/courier');

    const partner = renderWelcome({ name: 'Driton', role: 'restaurant' }, ctx);
    expect(partner.html).toContain('Set up your restaurant');
  });

  it('escapes names so they cannot inject markup', () => {
    const email = renderWelcome({ name: '<img src=x onerror=alert(1)>', role: 'customer' }, ctx);
    expect(email.html).not.toContain('<img');
    expect(email.html).toContain('&lt;img');
  });
});

describe('order confirmed email', () => {
  const email = renderOrderConfirmed(
    {
      orderId: IDS.order,
      customerName: 'Arta Krasniqi',
      restaurantName: 'Qebaptore te Sheshi',
      items,
      total: 1290,
      currency: 'EUR',
      deliveryAddress: 'Rr. Fehmi Agani 20, Prishtinë',
    },
    ctx,
  );

  it('lists every item, the line totals and the total paid', () => {
    expectWellFormed(email);
    expect(email.subject).toBe('Your order from Qebaptore te Sheshi is confirmed');
    expect(email.html).toContain('Qebapa, 10 pieces');
    expect(email.html).toContain('€8.00');
    expect(email.html).toContain('Pite with spinach');
    expect(email.html).toContain('€3.50');
    expect(email.html).toContain('€12.90');
    expect(email.html).toContain('Order 28950E');
  });

  it('links to the order tracking page', () => {
    expect(email.html).toContain(`href="https://dashly.example/orders/${IDS.order}"`);
    expect(email.text).toContain(`https://dashly.example/orders/${IDS.order}`);
  });

  it('has a plain-text version with the same facts', () => {
    expect(email.text).toContain('2 x Qebapa, 10 pieces - €8.00');
    expect(email.text).toContain('Total paid: €12.90');
    expect(email.text).toContain('Deliver to: Rr. Fehmi Agani 20, Prishtinë');
  });
});

describe('refund email', () => {
  it('says how much comes back and why', () => {
    const email = renderRefundIssued(
      {
        orderId: IDS.order,
        customerName: 'Arta Krasniqi',
        restaurantName: 'Qebaptore te Sheshi',
        amount: 940,
        currency: 'EUR',
        reason: 'restaurant_rejected',
      },
      ctx,
    );
    expectWellFormed(email);
    expect(email.subject).toBe('Your refund of €9.40 is on its way');
    expect(email.html).toContain('The restaurant could not take your order this time.');
    expect(email.text).toContain('Refunded: €9.40');
    expect(email.text).toContain('Restaurant: Qebaptore te Sheshi');
  });

  it('works without the restaurant name', () => {
    const email = renderRefundIssued(
      {
        orderId: IDS.order,
        customerName: 'Arta',
        restaurantName: null,
        amount: 100,
        currency: 'EUR',
        reason: 'no_courier_found',
      },
      ctx,
    );
    expect(email.text).not.toContain('Restaurant:');
    expect(email.text).toContain('could not find a courier');
  });
});

describe('delivered email', () => {
  it('confirms the delivery time in Prishtina time and repeats the receipt', () => {
    const email = renderOrderDelivered(
      {
        orderId: IDS.order,
        customerName: 'Arta Krasniqi',
        restaurantName: 'Qebaptore te Sheshi',
        items,
        total: 1290,
        currency: 'EUR',
        deliveredAt: '2026-12-21T12:31:00.000Z',
      },
      ctx,
    );
    expectWellFormed(email);
    expect(email.subject).toBe('Delivered: your order from Qebaptore te Sheshi');
    expect(email.html).toContain('21 December at 13:31');
    expect(email.html).toContain('€12.90');
    expect(email.text).toContain(`https://dashly.example/orders/${IDS.order}`);
  });
});
