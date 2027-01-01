'use client';

import { ShoppingBag } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/states/states';
import { amountBelowMinimum, cartSubtotal, setQuantity, type Cart } from '@/lib/cart/cart-rules';
import { saveCart } from '@/lib/cart/cart-store';
import { formatMoney } from '@/lib/format/money';
import { QuantityStepper } from './quantity-stepper';
import { SummaryRow } from '@/components/order/order-summary';
import { Alert } from '@/components/ui/alert';

/**
 * The cart's lines and totals. Used in the restaurant page's sidebar and in the
 * cart drawer, so both always agree.
 */
export function CartContents({
  cart,
  onCheckout,
  showRestaurantLink = true,
}: {
  cart: Cart;
  onCheckout?: () => void;
  showRestaurantLink?: boolean;
}) {
  if (!cart.restaurant || cart.lines.length === 0) {
    return (
      <EmptyState
        className="border-none py-10"
        illustration={<ShoppingBag className="size-8 stroke-[1.25] text-ink-faint" />}
        title="Your bag is empty"
        description="Add dishes from one restaurant and they will show up here."
      />
    );
  }

  const { restaurant } = cart;
  const subtotal = cartSubtotal(cart);
  const missing = amountBelowMinimum(cart);
  const progress = Math.min(100, Math.round((subtotal / Math.max(1, restaurant.minOrder)) * 100));

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-baseline justify-between gap-3 pb-3">
        <p className="text-sm text-ink-muted">From</p>
        {showRestaurantLink ? (
          <Link
            href={`/r/${restaurant.slug}`}
            className="truncate text-sm font-semibold text-ink underline-offset-4 hover:underline"
            onClick={onCheckout}
          >
            {restaurant.name}
          </Link>
        ) : (
          <span className="truncate text-sm font-semibold">{restaurant.name}</span>
        )}
      </div>

      <ul className="divide-y divide-hairline border-y border-hairline">
        {cart.lines.map((line) => (
          <li key={line.key} className="flex items-start gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{line.name}</p>
              {line.notes ? (
                <p className="mt-0.5 text-xs text-ink-muted italic">“{line.notes}”</p>
              ) : null}
              <div className="mt-2">
                <QuantityStepper
                  label={`Quantity of ${line.name}`}
                  value={line.quantity}
                  min={0}
                  onChange={(next) => saveCart(setQuantity(cart, line.key, next))}
                />
              </div>
            </div>
            <p className="text-sm font-semibold tabular-nums">
              {formatMoney(line.unitPrice * line.quantity, restaurant.currency)}
            </p>
          </li>
        ))}
      </ul>

      <div className="py-4">
        <dl className="space-y-1.5 text-sm">
          <SummaryRow label="Subtotal">{formatMoney(subtotal, restaurant.currency)}</SummaryRow>
          <SummaryRow label="Delivery">
            {restaurant.deliveryFee === 0
              ? 'Free'
              : formatMoney(restaurant.deliveryFee, restaurant.currency)}
          </SummaryRow>
        </dl>
        <p className="pt-2.5 text-xs text-ink-muted">
          Service fee and promo codes are applied at checkout.
        </p>
      </div>

      {missing > 0 ? (
        <Alert tone="warning" className="mb-4">
          <p>
            Add{' '}
            <strong className="tabular-nums">{formatMoney(missing, restaurant.currency)}</strong>{' '}
            more to reach the {formatMoney(restaurant.minOrder, restaurant.currency)} minimum.
          </p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-warning/20" aria-hidden="true">
            <div className="h-full bg-warning" style={{ width: `${progress}%` }} />
          </div>
        </Alert>
      ) : null}

      <div className="mt-auto">
        {missing > 0 ? (
          <Button size="lg" className="w-full" disabled>
            Go to checkout
          </Button>
        ) : (
          <Button asChild size="lg" className="w-full justify-between">
            <Link href="/checkout" onClick={onCheckout}>
              <span>Go to checkout</span>
              <span className="tabular-nums">{formatMoney(subtotal, restaurant.currency)}</span>
            </Link>
          </Button>
        )}
      </div>
    </div>
  );
}
