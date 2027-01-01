'use client';

import { MapPin } from 'lucide-react';
import Link from 'next/link';
import { CartButton } from '@/components/cart/cart-sheet';
import { Logo } from '@/components/brand/logo';
import { Button } from '@/components/ui/button';
import { useSession } from '@/components/providers/session-provider';
import { ROLE_HOME } from '@/lib/auth/roles';
import { UserMenu } from './user-menu';

/** Header of the customer-facing site. */
export function SiteHeader() {
  const { user } = useSession();
  const isStaff = user && user.role !== 'customer';

  return (
    <header className="sticky top-0 z-40 border-b border-hairline bg-surface/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-6">
        <Link href="/" aria-label="Dashly home" className="rounded-md">
          <Logo />
        </Link>
        <span className="hidden items-center gap-1.5 rounded-full bg-sunken px-3 py-1.5 text-caption font-semibold text-ink sm:inline-flex">
          <MapPin className="size-3.5 stroke-[2] text-brand" aria-hidden="true" />
          Delivering in Prishtina
        </span>

        <nav aria-label="Main" className="ml-auto flex items-center gap-1 sm:gap-2">
          {user ? (
            <Button asChild variant="ghost" className="hidden text-ink-muted sm:inline-flex">
              <Link href={isStaff ? ROLE_HOME[user.role] : '/orders'}>
                {isStaff ? 'Dashboard' : 'Orders'}
              </Link>
            </Button>
          ) : null}
          {!isStaff ? <CartButton /> : null}
          <UserMenu />
        </nav>
      </div>
    </header>
  );
}
