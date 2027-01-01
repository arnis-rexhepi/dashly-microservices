'use client';

import { ShoppingBag } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { CountBadge } from '@/components/ui/chip';
import { Dialog, DialogBody, DialogTrigger, SheetContent } from '@/components/ui/dialog';
import { cartItemCount, cartSubtotal } from '@/lib/cart/cart-rules';
import { useCart } from '@/lib/cart/cart-store';
import { formatMoney } from '@/lib/format/money';
import { cn } from '@/lib/utils';
import { CartContents } from './cart-contents';

/**
 * The cart as a side drawer. `children` is the button that opens it, so the
 * header and the restaurant page's mobile bar can share one drawer design.
 */
export function CartSheet({ children }: { children: React.ReactNode }) {
  const cart = useCart();
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <SheetContent
        title="Your bag"
        description="Dishes you are about to order"
        closeLabel="Close bag"
      >
        <DialogBody>
          <CartContents cart={cart} onCheckout={() => setOpen(false)} />
        </DialogBody>
      </SheetContent>
    </Dialog>
  );
}

/** Bag button in the header. */
export function CartButton() {
  const cart = useCart();
  const count = cartItemCount(cart);

  return (
    <CartSheet>
      {/* A round icon while the bag is empty; once it has food it also shows the total. */}
      <Button
        variant="secondary"
        size={count > 0 ? 'md' : 'icon'}
        className={cn(count > 0 && 'px-3.5 sm:px-4')}
      >
        <ShoppingBag aria-hidden="true" />
        {count > 0 ? (
          <>
            <span className="hidden tabular-nums sm:inline" aria-hidden="true">
              {formatMoney(cartSubtotal(cart), cart.restaurant?.currency)}
            </span>
            <CountBadge count={count} />
          </>
        ) : null}
        <span className="sr-only">{count === 1 ? 'Bag, 1 item' : `Bag, ${count} items`}</span>
      </Button>
    </CartSheet>
  );
}
