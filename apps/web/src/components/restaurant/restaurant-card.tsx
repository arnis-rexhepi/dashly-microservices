import { Clock } from 'lucide-react';
import Link from 'next/link';
import type { RestaurantSummary } from '@/lib/api/types';
import { formatDistance, formatMoney } from '@/lib/format/money';
import { closedLabel, cuisineLabel, deliveryWindow } from '@/lib/restaurants';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';
import { RestaurantCover } from './cover';
import { MetaDot, PriceLevel, Rating } from './meta';
import { Tag } from '@/components/ui/chip';

/** A restaurant in the browse grid. The whole card is one link. */
export function RestaurantCard({
  restaurant,
  now,
  priority = false,
}: {
  restaurant: RestaurantSummary;
  now?: Date;
  priority?: boolean;
}) {
  const closed = closedLabel(restaurant, now);
  const freeDelivery = restaurant.deliveryFee === 0;

  return (
    <Link
      href={`/r/${restaurant.slug}`}
      className="group block rounded-card focus-visible:outline-offset-4"
    >
      <article aria-label={restaurant.name}>
        <RestaurantCover
          name={restaurant.name}
          imageUrl={restaurant.imageUrl}
          closed={Boolean(closed)}
          priority={priority}
          className="[&_img]:group-hover:scale-[1.03]"
        >
          {closed ? (
            <Tag tone="photo" className="absolute top-3 left-3">
              {closed}
            </Tag>
          ) : freeDelivery ? (
            <Tag className="absolute top-3 left-3 bg-brand-strong text-white">Free delivery</Tag>
          ) : null}
          <Tag tone="photo" className="absolute right-3 bottom-3 tabular-nums">
            <Clock className="stroke-[2]" aria-hidden="true" />
            {deliveryWindow(restaurant.prepTimeMinutes)}
          </Tag>
        </RestaurantCover>

        <div className="mt-3 px-0.5">
          <div className="flex items-start justify-between gap-3">
            <h3 className="truncate text-lg leading-snug font-semibold">{restaurant.name}</h3>
            <Rating
              rating={restaurant.rating}
              count={restaurant.ratingCount}
              className="shrink-0 pt-0.5 text-sm"
            />
          </div>
          <p
            className={cn(
              'mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-muted tabular-nums',
              closed && 'opacity-80',
            )}
          >
            <span>{restaurant.cuisines.slice(0, 2).map(cuisineLabel).join(', ')}</span>
            {/* When the photo already carries the free delivery badge, don't repeat it here. */}
            {freeDelivery && !closed ? null : (
              <>
                <MetaDot />
                <span className={cn(freeDelivery && 'font-semibold text-brand-ink')}>
                  {freeDelivery
                    ? 'Free delivery'
                    : `${formatMoney(restaurant.deliveryFee, restaurant.currency)} delivery`}
                </span>
              </>
            )}
            <MetaDot />
            <PriceLevel level={restaurant.priceLevel} />
            {restaurant.distanceMeters !== undefined ? (
              <>
                <MetaDot />
                <span>{formatDistance(restaurant.distanceMeters)}</span>
              </>
            ) : null}
          </p>
        </div>
      </article>
    </Link>
  );
}

/** Placeholder with the same shape as a card, used while the list loads. */
export function RestaurantCardSkeleton() {
  return (
    <div>
      <Skeleton className="aspect-[4/3] w-full rounded-card" />
      <div className="mt-3 flex justify-between">
        <Skeleton className="h-5 w-36" />
        <Skeleton className="h-5 w-16" />
      </div>
      <Skeleton className="mt-2 h-4 w-48" />
    </div>
  );
}
