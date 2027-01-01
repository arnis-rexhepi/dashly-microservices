'use client';

import { Plus } from 'lucide-react';
import { isLocalImage } from '@/components/restaurant/cover';
import Image from 'next/image';
import { EmptyState, PlateMark } from '@/components/states/states';
import { Tag } from '@/components/ui/chip';
import type { MenuCategory, MenuItem } from '@/lib/api/types';
import { formatMoney } from '@/lib/format/money';
import { cn } from '@/lib/utils';
import { categoryAnchor } from './category-nav';
import { MenuTags } from './menu-tags';

/**
 * The menu as a grid of dish cards: name, a short description, the price, a photo
 * and an add button. A dish without a photo shows as a text-only card.
 */
export function MenuList({
  categories,
  currency,
  orderingDisabled,
  onSelect,
}: {
  categories: MenuCategory[];
  currency: string;
  orderingDisabled: boolean;
  onSelect: (item: MenuItem) => void;
}) {
  if (categories.length === 0) {
    return (
      <EmptyState
        illustration={<PlateMark />}
        title="The menu is being written"
        description="This kitchen has not published its dishes yet. Check back soon."
      />
    );
  }

  return (
    <div className="space-y-12">
      {categories.map((category) => (
        <section
          key={category.id}
          id={categoryAnchor(category.id)}
          aria-labelledby={`${categoryAnchor(category.id)}-title`}
          className="scroll-mt-36"
        >
          <div className="mb-4 flex items-baseline gap-2.5">
            <h2 id={`${categoryAnchor(category.id)}-title`} className="text-2xl font-bold">
              {category.name}
            </h2>
            <span className="text-sm font-semibold text-ink-faint tabular-nums">
              {category.items.length}
            </span>
          </div>
          <ul className="grid gap-3 md:grid-cols-2">
            {category.items.map((item) => (
              <MenuRow
                key={item.id}
                item={item}
                currency={currency}
                disabled={orderingDisabled || !item.available}
                onSelect={() => onSelect(item)}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function MenuRow({
  item,
  currency,
  disabled,
  onSelect,
}: {
  item: MenuItem;
  currency: string;
  disabled: boolean;
  onSelect: () => void;
}) {
  const soldOut = !item.available;
  return (
    <li
      className={cn(
        'group relative flex gap-4 rounded-card border border-hairline bg-surface p-4 transition-[border-color,box-shadow] duration-150',
        'has-[button:focus-visible]:ring-2 has-[button:focus-visible]:ring-ink has-[button:focus-visible]:ring-offset-2',
        !disabled && 'hover:border-hairline-strong hover:shadow-card',
      )}
    >
      <div className={cn('flex min-w-0 flex-1 flex-col', soldOut && 'opacity-55')}>
        <h3 className="text-base leading-snug font-semibold">
          {/* The button stretches over the whole card, so the card is one big tap target
              while the description and tags stay readable text. */}
          <button
            type="button"
            onClick={onSelect}
            disabled={disabled}
            className="text-left after:absolute after:inset-0 after:rounded-card focus-visible:outline-none disabled:cursor-not-allowed"
          >
            {item.name}
            <span className="sr-only">
              , {formatMoney(item.price, currency)}
              {soldOut ? ', sold out' : ''}
            </span>
          </button>
        </h3>
        {item.description ? (
          <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-ink-muted">
            {item.description}
          </p>
        ) : null}
        <MenuTags tags={item.tags} className="mt-2.5" />
        <div className="mt-auto flex items-center gap-3 pt-3" aria-hidden="true">
          <span className="text-md font-semibold tabular-nums">
            {formatMoney(item.price, currency)}
          </span>
          {soldOut ? <Tag>Sold out today</Tag> : null}
        </div>
      </div>

      <div className="relative flex shrink-0 flex-col items-end justify-between">
        {item.imageUrl ? (
          <div className="relative size-24 overflow-hidden rounded-thumb bg-sunken sm:size-28">
            <Image
              src={item.imageUrl}
              alt=""
              fill
              unoptimized={!isLocalImage(item.imageUrl)}
              sizes="112px"
              className="object-cover"
            />
          </div>
        ) : null}
        {!disabled ? (
          <span
            aria-hidden="true"
            className={cn(
              'grid size-9 place-items-center rounded-full bg-ink text-white transition-[background-color,transform] duration-150 group-hover:scale-105 group-hover:bg-brand-strong',
              item.imageUrl ? 'absolute -right-1.5 -bottom-1.5 ring-4 ring-surface' : 'mt-auto',
            )}
          >
            <Plus className="size-4 stroke-[2.25]" />
          </span>
        ) : null}
      </div>
    </li>
  );
}
