'use client';

import { useSyncExternalStore } from 'react';
import { EMPTY_CART, parseStoredCart, type Cart } from './cart-rules';

/**
 * The cart lives in localStorage so it survives reloads, and stays in sync
 * between tabs through the browser's `storage` event.
 */
const STORAGE_KEY = 'dashly.cart';

const listeners = new Set<() => void>();
let cached: { raw: string | null; cart: Cart } | null = null;

function read(): Cart {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!cached || cached.raw !== raw) cached = { raw, cart: parseStoredCart(raw) };
  return cached.cart;
}

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** Saves the cart and tells every component that shows it. */
export function saveCart(cart: Cart): void {
  if (cart.lines.length === 0) window.localStorage.removeItem(STORAGE_KEY);
  else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cart));
  notify();
}

export function clearCart(): void {
  saveCart(EMPTY_CART);
}

/** The current cart. On the server and during hydration it is empty. */
export function useCart(): Cart {
  return useSyncExternalStore(subscribe, read, () => EMPTY_CART);
}
