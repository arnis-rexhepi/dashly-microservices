'use client';

import { ArrowLeft, Clock, MapPin } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { CartContents } from '@/components/cart/cart-contents';
import { CartSheet } from '@/components/cart/cart-sheet';
import { AddToCartDialog } from '@/components/menu/add-to-cart-dialog';
import { CategoryNav } from '@/components/menu/category-nav';
import { MenuList } from '@/components/menu/menu-list';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import type { MenuItem, RestaurantDetail } from '@/lib/api/types';
import { cartItemCount, cartSubtotal, type CartRestaurant } from '@/lib/cart/cart-rules';
import { useCart } from '@/lib/cart/cart-store';
import { formatMoney } from '@/lib/format/money';
import { WEEK_ORDER, WEEKDAY_NAMES, cityWeekday } from '@/lib/format/time';
import {
  closedLabel,
  cuisineLabel,
  deliveryWindow,
  hoursFor,
  todayHoursLabel,
} from '@/lib/restaurants';
import { cn } from '@/lib/utils';
import { RestaurantCover } from './cover';
import { PriceLevel, Rating } from './meta';
import { Alert } from '@/components/ui/alert';
import { CountBadge, Tag } from '@/components/ui/chip';

/** The restaurant page: cover, practical info, the menu and the bag. */
export function RestaurantView({ restaurant }: { restaurant: RestaurantDetail }) {
  const cart = useCart();
  const [selected, setSelected] = useState<MenuItem | null>(null);
  const closed = closedLabel(restaurant);
  const cartRestaurant: CartRestaurant = {
    id: restaurant.id,
    slug: restaurant.slug,
    name: restaurant.name,
    minOrder: restaurant.minOrder,
    deliveryFee: restaurant.deliveryFee,
    currency: restaurant.currency,
  };
  const cartIsHere = cart.restaurant?.id === restaurant.id && cart.lines.length > 0;
  const categories = restaurant.menu.filter((category) => category.items.length > 0);

  return (
    <div className="pb-24 lg:pb-0">
      <div className="mx-auto max-w-7xl px-4 pt-4 sm:px-6 sm:pt-6">
        <RestaurantCover
          name={restaurant.name}
          imageUrl={restaurant.imageUrl}
          variant="hero"
          closed={Boolean(closed)}
          priority
          className="h-52 rounded-hero sm:h-85"
        >
          <div className="absolute inset-0 bg-linear-to-b from-ink/35 via-transparent to-transparent" />
          <Button
            asChild
            variant="secondary"
            size="sm"
            className="absolute top-4 left-4 border-transparent bg-surface/95 shadow-card backdrop-blur-sm"
          >
            <Link href="/">
              <ArrowLeft aria-hidden="true" />
              All restaurants
            </Link>
          </Button>
        </RestaurantCover>

        <Header restaurant={restaurant} />

        {closed ? (
          <Alert tone="warning" className="mt-6">
            <strong className="font-semibold">{closed}.</strong> Have a look at the menu; ordering
            opens when the kitchen does.
          </Alert>
        ) : null}
      </div>

      <CategoryNav categories={categories.map(({ id, name }) => ({ id, name }))} />

      <div className="mx-auto grid max-w-7xl gap-10 px-4 pt-8 sm:px-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <MenuList
          categories={categories}
          currency={restaurant.currency}
          orderingDisabled={Boolean(closed)}
          onSelect={setSelected}
        />

        <aside aria-label="Your bag" className="hidden lg:block">
          <div className="sticky top-36 rounded-card border border-hairline bg-surface p-5 shadow-card">
            <h2 className="mb-4 text-xl font-bold">Your bag</h2>
            <CartContents cart={cart} showRestaurantLink={false} />
          </div>
        </aside>
      </div>

      {cartIsHere ? (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-hairline bg-surface/95 p-3 backdrop-blur-md lg:hidden">
          <CartSheet>
            <Button size="lg" className="w-full justify-between">
              <span>
                View bag <CountBadge count={cartItemCount(cart)} tone="light" className="ml-1" />
              </span>
              <span className="tabular-nums">
                {formatMoney(cartSubtotal(cart), restaurant.currency)}
              </span>
            </Button>
          </CartSheet>
        </div>
      ) : null}

      <AddToCartDialog
        item={selected}
        restaurant={cartRestaurant}
        onClose={() => setSelected(null)}
      />
    </div>
  );
}

function Header({ restaurant }: { restaurant: RestaurantDetail }) {
  const today = cityWeekday();
  const facts: { key: string; value: React.ReactNode }[] = [
    {
      key: 'rating',
      value: <Rating rating={restaurant.rating} count={restaurant.ratingCount} />,
    },
    { key: 'time', value: deliveryWindow(restaurant.prepTimeMinutes) },
    {
      key: 'fee',
      value:
        restaurant.deliveryFee === 0
          ? 'Free delivery'
          : `${formatMoney(restaurant.deliveryFee, restaurant.currency)} delivery`,
    },
    {
      key: 'minimum',
      value: `Min. order ${formatMoney(restaurant.minOrder, restaurant.currency)}`,
    },
    { key: 'price', value: <PriceLevel level={restaurant.priceLevel} /> },
  ];

  return (
    <section aria-label="About this restaurant" className="pt-6">
      <p className="text-sm font-semibold text-brand-ink">
        {restaurant.cuisines.map(cuisineLabel).join(' · ')}
      </p>
      <h1 className="mt-1.5 text-4xl font-bold sm:text-5xl">{restaurant.name}</h1>
      {restaurant.description ? (
        <p className="mt-3 max-w-2xl text-base leading-relaxed text-ink-muted">
          {restaurant.description}
        </p>
      ) : null}

      <ul className="mt-5 flex flex-wrap gap-2 tabular-nums">
        {facts.map((fact) => (
          <li key={fact.key}>
            <Tag size="md" className="text-ink">
              {fact.value}
            </Tag>
          </li>
        ))}
      </ul>

      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-ink-muted">
        <span className="inline-flex items-center gap-1.5">
          <MapPin className="size-4 stroke-[1.75]" aria-hidden="true" />
          {restaurant.address.line}
        </span>
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="link" className="gap-1.5 text-sm text-ink">
              <Clock aria-hidden="true" />
              {todayHoursLabel(restaurant.openingHours, today)}
            </Button>
          </DialogTrigger>
          <DialogContent title="Opening hours" description="Prishtina time">
            <DialogBody>
              <table className="w-full text-sm">
                <tbody>
                  {WEEK_ORDER.map((day) => (
                    <tr
                      key={day}
                      className={cn(
                        'border-b border-hairline last:border-0',
                        day === today && 'font-semibold',
                      )}
                    >
                      <th scope="row" className="py-2.5 text-left font-normal">
                        {WEEKDAY_NAMES[day]}
                        {day === today ? (
                          <span className="ml-2 text-xs text-brand-ink">today</span>
                        ) : null}
                      </th>
                      <td className="py-2.5 text-right tabular-nums">
                        {hoursFor(restaurant.openingHours, day)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </DialogBody>
          </DialogContent>
        </Dialog>
      </div>
    </section>
  );
}
