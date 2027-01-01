'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { QuantityStepper } from '@/components/cart/quantity-stepper';
import { Button } from '@/components/ui/button';
import {
  ConfirmDialog,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Textarea } from '@/components/ui/input';
import type { MenuItem } from '@/lib/api/types';
import { addToCart, startNewCart, type CartRestaurant } from '@/lib/cart/cart-rules';
import { saveCart, useCart } from '@/lib/cart/cart-store';
import { formatMoney } from '@/lib/format/money';
import { MenuTags } from './menu-tags';

/** Choose quantity and add a note before a dish goes into the bag. */
export function AddToCartDialog({
  item,
  restaurant,
  onClose,
}: {
  item: MenuItem | null;
  restaurant: CartRestaurant;
  onClose: () => void;
}) {
  return (
    <Dialog open={item !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      {item ? (
        // Keyed by dish so quantity and note start fresh for every dish.
        <AddToCartForm key={item.id} item={item} restaurant={restaurant} onDone={onClose} />
      ) : null}
    </Dialog>
  );
}

function AddToCartForm({
  item,
  restaurant,
  onDone,
}: {
  item: MenuItem;
  restaurant: CartRestaurant;
  onDone: () => void;
}) {
  const cart = useCart();
  const [quantity, setQuantity] = useState(1);
  const [notes, setNotes] = useState('');
  const [conflict, setConflict] = useState<string | null>(null);

  const dish = { id: item.id, name: item.name, price: item.price };

  const confirmAdded = () => {
    toast.success(`${quantity} × ${item.name} added to your bag`);
    onDone();
  };

  const handleAdd = () => {
    const result = addToCart(cart, restaurant, dish, quantity, notes);
    if (result.status === 'other_restaurant') {
      setConflict(result.current.name);
      return;
    }
    saveCart(result.cart);
    confirmAdded();
  };

  const handleStartOver = () => {
    saveCart(startNewCart(restaurant, dish, quantity, notes));
    setConflict(null);
    confirmAdded();
  };

  return (
    <>
      <DialogContent title={item.name} description={item.description || undefined}>
        <DialogBody className="space-y-5">
          <div className="flex items-center justify-between gap-4">
            <MenuTags tags={item.tags} />
            <p className="ml-auto text-xl font-bold tabular-nums">
              {formatMoney(item.price, restaurant.currency)}
            </p>
          </div>
          <div className="flex items-center justify-between gap-4 border-y border-hairline py-4">
            <span className="text-sm font-semibold" aria-hidden="true">
              Quantity
            </span>
            <QuantityStepper label="Quantity" value={quantity} onChange={setQuantity} size="md" />
          </div>
          <Field
            label="Note for the kitchen"
            htmlFor="dish-notes"
            optional
            hint="Allergies or small changes, like “no onion”."
          >
            <Textarea
              id="dish-notes"
              value={notes}
              maxLength={300}
              onChange={(event) => setNotes(event.target.value)}
              rows={2}
            />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button
            size="lg"
            className="w-full justify-between sm:w-auto sm:min-w-64"
            onClick={handleAdd}
          >
            <span>Add {quantity} to bag</span>
            <span className="tabular-nums">
              {formatMoney(item.price * quantity, restaurant.currency)}
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>

      <ConfirmDialog
        open={conflict !== null}
        onOpenChange={(open) => {
          if (!open) setConflict(null);
        }}
        title="Start a new bag?"
        description={`Your bag has dishes from ${conflict}. One order comes from one kitchen, so adding this will empty it.`}
        confirmLabel={`Empty bag and add`}
        cancelLabel="Keep my bag"
        onConfirm={handleStartOver}
      />
    </>
  );
}
