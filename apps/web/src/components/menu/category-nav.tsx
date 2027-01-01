'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

export const categoryAnchor = (id: string) => `menu-${id}`;

/**
 * Sticky list of menu categories. It highlights the category being read and
 * keeps that link in view inside the horizontally scrolling bar.
 */
export function CategoryNav({ categories }: { categories: { id: string; name: string }[] }) {
  const [active, setActive] = useState(categories[0]?.id ?? '');
  const navRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sections = categories
      .map((category) => document.getElementById(categoryAnchor(category.id)))
      .filter((element): element is HTMLElement => element !== null);
    if (sections.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible) setActive(visible.target.id.replace('menu-', ''));
      },
      // Count a section as "being read" when it crosses the band just under the sticky bars.
      { rootMargin: '-140px 0px -55% 0px' },
    );
    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, [categories]);

  useEffect(() => {
    const nav = navRef.current;
    const link = nav?.querySelector<HTMLElement>(`[data-category="${active}"]`);
    if (nav && link) {
      nav.scrollTo({
        left: link.offsetLeft - nav.clientWidth / 2 + link.clientWidth / 2,
        behavior: 'smooth',
      });
    }
  }, [active]);

  if (categories.length < 2) return null;

  return (
    <nav
      aria-label="Menu categories"
      className="sticky top-16 z-20 mt-8 border-b border-hairline bg-surface/90 backdrop-blur-md"
    >
      <div
        ref={navRef}
        className="mx-auto flex max-w-7xl gap-1.5 overflow-x-auto px-4 py-2.5 [scrollbar-width:none] sm:px-6"
      >
        {categories.map((category) => (
          <a
            key={category.id}
            href={`#${categoryAnchor(category.id)}`}
            data-category={category.id}
            aria-current={active === category.id ? 'true' : undefined}
            onClick={() => setActive(category.id)}
            className={cn(
              'shrink-0 rounded-full px-4 py-2 text-sm font-semibold whitespace-nowrap transition-colors duration-150',
              active === category.id
                ? 'bg-ink text-white'
                : 'text-ink-muted hover:bg-sunken hover:text-ink',
            )}
          >
            {category.name}
          </a>
        ))}
      </div>
    </nav>
  );
}
