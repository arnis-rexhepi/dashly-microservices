/**
 * Cart rules, kept free of React and storage so they are easy to test.
 * A cart holds dishes from one restaurant at a time, because one order goes to
 * one kitchen and one courier.
 */

/** The API accepts between 1 and 50 of each dish per order. */
export const MAX_QUANTITY = 50;

export interface CartRestaurant {
  id: string;
  slug: string;
  name: string;
  minOrder: number;
  deliveryFee: number;
  currency: string;
}

export interface CartLine {
  /** Same dish with a different note is a separate line ("no onion" vs plain). */
  key: string;
  menuItemId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  notes?: string;
}

export interface Cart {
  restaurant: CartRestaurant | null;
  lines: CartLine[];
}

export interface CartDish {
  id: string;
  name: string;
  price: number;
}

export const EMPTY_CART: Cart = { restaurant: null, lines: [] };

export type AddResult =
  { status: 'added'; cart: Cart } | { status: 'other_restaurant'; current: CartRestaurant };

function clampQuantity(quantity: number): number {
  return Math.min(MAX_QUANTITY, Math.max(1, Math.floor(quantity)));
}

function normaliseNotes(notes?: string): string | undefined {
  const trimmed = notes?.trim();
  return trimmed ? trimmed.slice(0, 300) : undefined;
}

export function lineKey(menuItemId: string, notes?: string): string {
  return `${menuItemId}::${normaliseNotes(notes) ?? ''}`;
}

/**
 * Adds a dish. When the cart already holds another restaurant's food nothing
 * changes and the caller should ask the person before starting a new cart.
 */
export function addToCart(
  cart: Cart,
  restaurant: CartRestaurant,
  dish: CartDish,
  quantity: number,
  notes?: string,
): AddResult {
  if (cart.restaurant && cart.restaurant.id !== restaurant.id && cart.lines.length > 0) {
    return { status: 'other_restaurant', current: cart.restaurant };
  }

  const cleanNotes = normaliseNotes(notes);
  const key = lineKey(dish.id, cleanNotes);
  const existing = cart.lines.find((line) => line.key === key);
  const lines = existing
    ? cart.lines.map((line) =>
        line.key === key ? { ...line, quantity: clampQuantity(line.quantity + quantity) } : line,
      )
    : [
        ...cart.lines,
        {
          key,
          menuItemId: dish.id,
          name: dish.name,
          unitPrice: dish.price,
          quantity: clampQuantity(quantity),
          ...(cleanNotes ? { notes: cleanNotes } : {}),
        },
      ];

  // Refresh the restaurant details too, so fee and minimum stay current.
  return { status: 'added', cart: { restaurant, lines } };
}

/** Empties the cart and starts it again with the given dish. */
export function startNewCart(
  restaurant: CartRestaurant,
  dish: CartDish,
  quantity: number,
  notes?: string,
): Cart {
  const result = addToCart(EMPTY_CART, restaurant, dish, quantity, notes);
  return result.status === 'added' ? result.cart : EMPTY_CART;
}

/** Sets a line's quantity; zero or less removes the line. */
export function setQuantity(cart: Cart, key: string, quantity: number): Cart {
  const lines =
    quantity <= 0
      ? cart.lines.filter((line) => line.key !== key)
      : cart.lines.map((line) =>
          line.key === key ? { ...line, quantity: clampQuantity(quantity) } : line,
        );
  return lines.length === 0 ? EMPTY_CART : { ...cart, lines };
}

export function cartSubtotal(cart: Cart): number {
  return cart.lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
}

export function cartItemCount(cart: Cart): number {
  return cart.lines.reduce((sum, line) => sum + line.quantity, 0);
}

/** How much more food is needed to reach the restaurant's minimum order; 0 when reached. */
export function amountBelowMinimum(cart: Cart): number {
  if (!cart.restaurant) return 0;
  return Math.max(0, cart.restaurant.minOrder - cartSubtotal(cart));
}

/** Reads a stored cart and drops anything that does not look like a cart. */
export function parseStoredCart(raw: string | null): Cart {
  if (!raw) return EMPTY_CART;
  try {
    const value = JSON.parse(raw) as Partial<Cart>;
    if (!value || !Array.isArray(value.lines) || !value.restaurant) return EMPTY_CART;
    const lines = value.lines.filter(
      (line): line is CartLine =>
        typeof line?.menuItemId === 'string' &&
        typeof line.unitPrice === 'number' &&
        typeof line.quantity === 'number' &&
        line.quantity > 0,
    );
    return lines.length ? { restaurant: value.restaurant, lines } : EMPTY_CART;
  } catch {
    return EMPTY_CART;
  }
}
