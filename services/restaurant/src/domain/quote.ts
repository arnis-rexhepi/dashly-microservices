import { AppError } from '@dashly/node-kit';
import { getOpenStatus, type OpeningHoursEntry } from './opening-hours.js';

/** What pricing needs to know about the restaurant. */
export interface QuoteRestaurant {
  id: string;
  name: string;
  addressLine: string;
  lat: number;
  lng: number;
  isAcceptingOrders: boolean;
  openingHours: OpeningHoursEntry[];
  deliveryFee: number;
  minOrder: number;
  currency: string;
  prepTimeMinutes: number;
}

/** A menu item as stored, possibly from another restaurant. */
export interface QuoteMenuItem {
  id: string;
  restaurantId: string;
  name: string;
  price: number;
  available: boolean;
}

export interface QuoteRequestLine {
  menuItemId: string;
  quantity: number;
}

export interface QuoteLine {
  menuItemId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
}

/** The priced order, in the shape `POST /internal/quotes` returns. */
export interface Quote {
  restaurant: {
    id: string;
    name: string;
    address: { line: string; location: { lat: number; lng: number } };
    isOpen: boolean;
    isAcceptingOrders: boolean;
    deliveryFee: number;
    minOrder: number;
    currency: string;
    prepTimeMinutes: number;
  };
  lines: QuoteLine[];
  subtotal: number;
}

/**
 * Prices an order with the current menu. Prices always come from the database, never
 * from the client. Throws `restaurant_closed` when the restaurant cannot take orders
 * right now, and `item_unavailable` naming every line that cannot be ordered.
 */
export function buildQuote(
  restaurant: QuoteRestaurant,
  menuItems: readonly QuoteMenuItem[],
  request: readonly QuoteRequestLine[],
  now: Date,
): Quote {
  const { isOpen } = getOpenStatus(restaurant.openingHours, now);
  if (!isOpen || !restaurant.isAcceptingOrders) {
    throw AppError.unprocessable(
      'restaurant_closed',
      isOpen
        ? `${restaurant.name} is not taking orders right now.`
        : `${restaurant.name} is closed right now.`,
    );
  }

  const byId = new Map(menuItems.map((item) => [item.id, item]));
  const problems: Record<string, string> = {};
  const lines: QuoteLine[] = [];

  request.forEach((line, index) => {
    const item = byId.get(line.menuItemId);
    if (!item || item.restaurantId !== restaurant.id) {
      problems[`items.${index}.menuItemId`] = 'Not on this menu';
    } else if (!item.available) {
      problems[`items.${index}.menuItemId`] = 'Sold out';
    } else {
      lines.push({
        menuItemId: item.id,
        name: item.name,
        unitPrice: item.price,
        quantity: line.quantity,
        lineTotal: item.price * line.quantity,
      });
    }
  });

  if (Object.keys(problems).length > 0) {
    throw AppError.unprocessable(
      'item_unavailable',
      'Some items cannot be ordered right now.',
      problems,
    );
  }

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      address: {
        line: restaurant.addressLine,
        location: { lat: restaurant.lat, lng: restaurant.lng },
      },
      isOpen,
      isAcceptingOrders: restaurant.isAcceptingOrders,
      deliveryFee: restaurant.deliveryFee,
      minOrder: restaurant.minOrder,
      currency: restaurant.currency,
      prepTimeMinutes: restaurant.prepTimeMinutes,
    },
    lines,
    subtotal: lines.reduce((sum, line) => sum + line.lineTotal, 0),
  };
}
