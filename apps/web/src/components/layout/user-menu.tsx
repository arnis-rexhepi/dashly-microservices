'use client';

import { LogOut, Receipt, LayoutDashboard } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useSession } from '@/components/providers/session-provider';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ROLE_HOME, ROLE_LABEL } from '@/lib/auth/roles';
import { cn, initials } from '@/lib/utils';

/** The signed-in person's menu, or a sign-in link. */
export function UserMenu({ tone = 'light' }: { tone?: 'light' | 'dark' }) {
  const { status, user, signOut } = useSession();
  const router = useRouter();

  if (status === 'loading') {
    return (
      <div
        className={cn('size-control rounded-full', tone === 'dark' ? 'bg-white/10' : 'bg-sunken')}
        aria-hidden="true"
      />
    );
  }

  if (!user) {
    return (
      <Button asChild variant={tone === 'dark' ? 'secondary' : 'ink'}>
        <Link href="/login">Sign in</Link>
      </Button>
    );
  }

  const handleSignOut = async () => {
    try {
      await signOut();
    } finally {
      router.push('/');
      toast('You are signed out.');
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Account menu for ${user.name}`}
          className={cn(
            'grid size-control place-items-center rounded-full text-sm font-semibold transition-colors duration-150',
            tone === 'dark'
              ? 'bg-white/10 text-white hover:bg-white/20'
              : 'bg-ink text-white hover:bg-ink/85',
          )}
        >
          {initials(user.name)}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>
          <p className="font-semibold">{user.name}</p>
          <p className="truncate text-xs text-ink-muted">{user.email}</p>
          <p className="eyebrow mt-1.5">{ROLE_LABEL[user.role]}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {user.role === 'customer' ? (
          <DropdownMenuItem asChild>
            <Link href="/orders">
              <Receipt /> Your orders
            </Link>
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem asChild>
            <Link href={ROLE_HOME[user.role]}>
              <LayoutDashboard /> Open dashboard
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => void handleSignOut()}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
