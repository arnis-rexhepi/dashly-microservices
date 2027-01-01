import { Flame, Leaf, Sprout, Star, type LucideIcon } from 'lucide-react';
import { Tag } from '@/components/ui/chip';
import type { MenuTag } from '@/lib/api/types';
import { cn } from '@/lib/utils';

/** The tags a restaurant can put on a dish, in the order the editor offers them. */
export const MENU_TAGS = {
  popular: { label: 'Popular', icon: Star, tone: 'brand' },
  vegetarian: { label: 'Vegetarian', icon: Leaf, tone: 'success' },
  vegan: { label: 'Vegan', icon: Sprout, tone: 'success' },
  spicy: { label: 'Spicy', icon: Flame, tone: 'brand' },
} as const satisfies Record<string, { label: string; icon: LucideIcon; tone: 'brand' | 'success' }>;

export type KnownMenuTag = keyof typeof MENU_TAGS;

function isKnownTag(tag: MenuTag): tag is KnownMenuTag {
  return tag in MENU_TAGS;
}

/** Menu tags as small tinted badges with an icon. */
export function MenuTags({ tags, className }: { tags: MenuTag[]; className?: string }) {
  const known = tags.filter(isKnownTag);
  if (known.length === 0) return null;
  return (
    <ul className={cn('flex flex-wrap gap-1.5', className)}>
      {known.map((tag) => {
        const { label, icon: Icon, tone } = MENU_TAGS[tag];
        return (
          <li key={tag}>
            <Tag tone={tone}>
              <Icon className="stroke-[2]" aria-hidden="true" />
              {label}
            </Tag>
          </li>
        );
      })}
    </ul>
  );
}
