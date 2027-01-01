'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useSession } from '@/components/providers/session-provider';
import { MessagePage } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import type { Role } from '@/lib/api/types';
import { ROLE_HOME, ROLE_LABEL } from '@/lib/auth/roles';

/**
 * Shows its children only to the given role. Signed-out visitors go to sign-in;
 * people with another role get a short explanation and a link to their own area.
 * This is a convenience for the interface; the services enforce roles themselves.
 */
export function RequireRole({
  role,
  fallback,
  children,
}: {
  role: Role;
  fallback: React.ReactNode;
  children: React.ReactNode;
}) {
  const { status, user } = useSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status === 'anonymous') {
      router.replace(`/login?next=${encodeURIComponent(`${pathname}${window.location.search}`)}`);
    }
  }, [status, router, pathname]);

  if (status !== 'authenticated' || !user) return <>{fallback}</>;

  if (user.role !== role) {
    return (
      <MessagePage
        eyebrow="Wrong door"
        title={`This area is for ${ROLE_LABEL[role].toLowerCase()}s`}
        actions={
          <Button asChild>
            <Link href={ROLE_HOME[user.role]}>Go to my dashboard</Link>
          </Button>
        }
      >
        You are signed in as {user.name}, a {ROLE_LABEL[user.role].toLowerCase()}. Your own
        dashboard is one click away.
      </MessagePage>
    );
  }

  return <>{children}</>;
}
