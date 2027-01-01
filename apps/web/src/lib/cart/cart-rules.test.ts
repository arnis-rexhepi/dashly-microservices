import { describe, expect, it } from 'vitest';
import {
  EMPTY_CART,
  MAX_QUANTITY,
  addToCart,
  amountBelowMinimum,
  cartItemCount,
  cartSubtotal,
  parseStoredCart,
  setQuantity,
  startNewCart,
  type Cart,
  type CartRestaurant,
} from './cart-rules';

const grill: CartRestaurant = {
  id: 'r1',
  slug: 'qebaptore-te-sheshi',
  name: 'Qebaptore te Sheshi',
  minOrder: 500,
  deliveryFee: 100,
  currency: 'EUR',
};
const bakery: CartRestaurant = { ...grill, id: 'r2', slug: 'furra-agimi', name: 'Furra Agimi' };
const qebapa = { id: 'm1', name: 'Qebapa, 10 pieces', price: 400 };
const salad = { id: 'm2', name: 'Sallatë shope', price: 250 };

function added(result: ReturnType<typeof addToCart>): Cart {
  if (result.status !== 'added') throw new Error('expected the dish to be added');
  return result.cart;
}

describe('cart rules', () => {
  it('adds dishes and merges the same dish with the same note', () => {
    let cart = added(addToCart(EMPTY_CART, grill, qebapa, 1));
    cart = added(addToCart(cart, grill, qebapa, 2));
    cart = added(addToCart(cart, grill, salad, 1));
    expect(cart.lines).toHaveLength(2);
    expect(cart.lines[0]?.quantity).toBe(3);
    expect(cartItemCount(cart)).toBe(4);
    expect(cartSubtotal(cart)).toBe(3 * 400 + 250);
  });

  it('keeps the same dish with a different note as its own line', () => {
    let cart = added(addToCart(EMPTY_CART, grill, qebapa, 1));
    cart = added(addToCart(cart, grill, qebapa, 1, '  no onion '));
    expect(cart.lines).toHaveLength(2);
    expect(cart.lines[1]?.notes).toBe('no onion');
  });

  it('refuses dishes from a second restaurant until the person starts over', () => {
    const cart = added(addToCart(EMPTY_CART, grill, qebapa, 1));
    const result = addToCart(cart, bakery, salad, 1);
    expect(result).toEqual({ status: 'other_restaurant', current: grill });

    const fresh = startNewCart(bakery, salad, 2);
    expect(fresh.restaurant?.id).toBe('r2');
    expect(fresh.lines).toHaveLength(1);
    expect(cartItemCount(fresh)).toBe(2);
  });

  it('keeps quantities between 1 and the API maximum', () => {
    let cart = added(addToCart(EMPTY_CART, grill, qebapa, 60));
    expect(cart.lines[0]?.quantity).toBe(MAX_QUANTITY);
    cart = setQuantity(cart, cart.lines[0]!.key, 7);
    expect(cart.lines[0]?.quantity).toBe(7);
    cart = setQuantity(cart, cart.lines[0]!.key, 0);
    expect(cart).toEqual(EMPTY_CART);
  });

  it('reports how far the bag is from the minimum order', () => {
    const cart = added(addToCart(EMPTY_CART, grill, salad, 1));
    expect(amountBelowMinimum(cart)).toBe(500 - 250);
    const enough = added(addToCart(cart, grill, qebapa, 1));
    expect(amountBelowMinimum(enough)).toBe(0);
  });

  it('ignores broken data in storage', () => {
    expect(parseStoredCart(null)).toEqual(EMPTY_CART);
    expect(parseStoredCart('{not json')).toEqual(EMPTY_CART);
    expect(
      parseStoredCart(JSON.stringify({ restaurant: grill, lines: [{ menuItemId: 'x' }] })),
    ).toEqual(EMPTY_CART);
    const cart = added(addToCart(EMPTY_CART, grill, qebapa, 2));
    expect(parseStoredCart(JSON.stringify(cart))).toEqual(cart);
  });
});
