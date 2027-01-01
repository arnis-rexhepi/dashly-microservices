import { AppError } from '@dashly/node-kit';
import { describe, expect, it } from 'vitest';
import { buildQuote, type QuoteMenuItem, type QuoteRestaurant } from '../src/domain/quote.js';

const restaurant: QuoteRestaurant = {
  id: 'r1',
  name: 'Qebaptore',
  addressLine: 'Rr. Garibaldi 8, Prishtinë',
  lat: 42.6608,
  lng: 21.1641,
  isAcceptingOrders: true,
  openingHours: [1, 2, 3, 4, 5, 6, 0].map((day) => ({ day, open: '10:00', close: '22:00' })),
  deliveryFee: 150,
  minOrder: 800,
  currency: 'EUR',
  prepTimeMinutes: 25,
};

const items: QuoteMenuItem[] = [
  { id: 'qebapa', restaurantId: 'r1', name: 'Qebapa, 10 pieces', price: 400, available: true },
  { id: 'salad', restaurantId: 'r1', name: 'Sallatë shope', price: 250, available: true },
  { id: 'soldout', restaurantId: 'r1', name: 'Tullumba', price: 200, available: false },
  { id: 'elsewhere', restaurantId: 'r2', name: 'Pizza', price: 600, available: true },
];

const noon = new Date('2026-12-21T12:00:00+01:00');
const night = new Date('2026-12-21T23:30:00+01:00');

function errorOf(fn: () => unknown): AppError {
  try {
    fn();
  } catch (err) {
    if (err instanceof AppError) return err;
    throw err;
  }
  throw new Error('expected an AppError');
}

describe('buildQuote', () => {
  it('prices every line from the menu and sums the subtotal', () => {
    const quote = buildQuote(
      restaurant,
      items,
      [
        { menuItemId: 'qebapa', quantity: 2 },
        { menuItemId: 'salad', quantity: 1 },
      ],
      noon,
    );
    expect(quote.lines).toEqual([
      {
        menuItemId: 'qebapa',
        name: 'Qebapa, 10 pieces',
        unitPrice: 400,
        quantity: 2,
        lineTotal: 800,
      },
      { menuItemId: 'salad', name: 'Sallatë shope', unitPrice: 250, quantity: 1, lineTotal: 250 },
    ]);
    expect(quote.subtotal).toBe(1050);
    expect(quote.restaurant).toMatchObject({
      id: 'r1',
      isOpen: true,
      isAcceptingOrders: true,
      deliveryFee: 150,
      minOrder: 800,
      currency: 'EUR',
      address: { line: 'Rr. Garibaldi 8, Prishtinë', location: { lat: 42.6608, lng: 21.1641 } },
    });
  });

  it('refuses when the restaurant is closed', () => {
    const error = errorOf(() =>
      buildQuote(restaurant, items, [{ menuItemId: 'qebapa', quantity: 1 }], night),
    );
    expect(error).toMatchObject({ statusCode: 422, code: 'restaurant_closed' });
  });

  it('refuses when the restaurant paused orders, even inside its hours', () => {
    const paused = { ...restaurant, isAcceptingOrders: false };
    expect(
      errorOf(() => buildQuote(paused, items, [{ menuItemId: 'qebapa', quantity: 1 }], noon)).code,
    ).toBe('restaurant_closed');
  });

  it('names every line that cannot be ordered', () => {
    const error = errorOf(() =>
      buildQuote(
        restaurant,
        items,
        [
          { menuItemId: 'qebapa', quantity: 1 },
          { menuItemId: 'unknown', quantity: 1 },
          { menuItemId: 'soldout', quantity: 1 },
          { menuItemId: 'elsewhere', quantity: 1 },
        ],
        noon,
      ),
    );
    expect(error).toMatchObject({ statusCode: 422, code: 'item_unavailable' });
    expect(error.fields).toEqual({
      'items.1.menuItemId': 'Not on this menu',
      'items.2.menuItemId': 'Sold out',
      'items.3.menuItemId': 'Not on this menu',
    });
  });
});
