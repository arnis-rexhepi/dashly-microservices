'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Logo, LogoMark } from '@/components/brand/logo';
import { cn } from '@/lib/utils';
import { UserMenu } from './user-menu';

export interface StaffNavItem {
  href: string;
  label: string;
  /** Match only this exact path, for the area's home link. */
  exact?: boolean;
}

/**
 * Dark top bar for the work areas (restaurant, courier, operations). The ink
 * colour makes it obvious at a glance that this is a tool, not the shop.
 */
export function StaffHeader({
  area,
  homeHref,
  nav,
  children,
}: {
  area: string;
  homeHref: string;
  nav: StaffNavItem[];
  children?: React.ReactNode;
}) {
  const pathname = usePathname();
  return (
    <header className="sticky top-0 z-40 bg-ink text-white">
      {/* On phones the menu gets its own full-width row under the logo, so no tab is cut off. */}
      <div className="mx-auto flex max-w-app flex-wrap items-center gap-x-2 px-4 sm:h-14 sm:flex-nowrap sm:gap-x-4 sm:px-6">
        <Link
          href={homeHref}
          className="flex h-14 shrink-0 items-center rounded-md"
          aria-label={`Dashly ${area} home`}
        >
          {/* Phones drop the area label so every tab still fits. */}
          <span className="sm:hidden">
            <LogoMark />
          </span>
          <span className="hidden sm:block">
            <Logo tone="light" suffix={area} />
          </span>
        </Link>
        {nav.length > 0 ? (
          <nav
            aria-label={area}
            className="order-last -mx-4 flex h-11 w-[calc(100%+2rem)] items-stretch gap-1 overflow-x-auto border-t border-white/10 px-1 [scrollbar-width:none] sm:order-none sm:mx-0 sm:h-full sm:w-auto sm:border-0 sm:px-0"
          >
            {nav.map((item) => {
              const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex items-center border-b-2 px-3 text-sm whitespace-nowrap transition-colors duration-150',
                    active
                      ? 'border-brand text-white'
                      : 'border-transparent text-white/60 hover:text-white',
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        ) : null}
        <div className="ml-auto flex h-14 shrink-0 items-center gap-3">
          {children}
          <UserMenu tone="dark" />
        </div>
      </div>
    </header>
  );
}

/** Stands in for the header while the area loads, at the same height on every screen size. */
export function StaffHeaderSkeleton({ withNav = true }: { withNav?: boolean }) {
  return <div aria-hidden="true" className={cn('bg-ink', withNav ? 'h-25 sm:h-14' : 'h-14')} />;
}
