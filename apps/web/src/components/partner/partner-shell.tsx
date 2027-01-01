'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { RequireRole } from '@/components/auth/require-role';
import {
  StaffHeader,
  StaffHeaderSkeleton,
  type StaffNavItem,
} from '@/components/layout/staff-header';
import { ErrorState } from '@/components/states/states';
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { partnerApi } from '@/lib/api/endpoints';
import { errorMessage, isApiError } from '@/lib/api/errors';
import type { PartnerRestaurant } from '@/lib/api/types';

import { Onboarding } from './onboarding';
import { PARTNER_RESTAURANT_KEY, PartnerProvider } from './partner-context';
import { Page } from '@/components/layout/page';

const NAV: StaffNavItem[] = [
  { href: '/partner', label: 'Orders', exact: true },
  { href: '/partner/history', label: 'History' },
  { href: '/partner/menu', label: 'Menu' },
  { href: '/partner/settings', label: 'Settings' },
];

/** Frame of the restaurant area: role check, first-time setup and navigation. */
export function PartnerShell({ children }: { children: React.ReactNode }) {
  return (
    <RequireRole role="restaurant" fallback={<ShellSkeleton />}>
      <PartnerArea>{children}</PartnerArea>
    </RequireRole>
  );
}

function PartnerArea({ children }: { children: React.ReactNode }) {
  const restaurant = useQuery({
    queryKey: PARTNER_RESTAURANT_KEY,
    queryFn: partnerApi.restaurant,
    retry: (count, error) => !(isApiError(error) && error.status === 404) && count < 2,
  });

  if (restaurant.isPending) return <ShellSkeleton />;

  if (restaurant.isError) {
    if (isApiError(restaurant.error) && restaurant.error.status === 404) {
      return (
        <>
          <StaffHeader area="Partner" homeHref="/partner" nav={[]} />
          <main id="main">
            <Onboarding />
          </main>
        </>
      );
    }
    return (
      <>
        <StaffHeader area="Partner" homeHref="/partner" nav={[]} />
        <main id="main">
          <Page width="narrow">
            <ErrorState
              title="Your restaurant did not load"
              error={restaurant.error}
              onRetry={() => void restaurant.refetch()}
              retrying={restaurant.isFetching}
            />
          </Page>
        </main>
      </>
    );
  }

  return (
    <PartnerProvider value={restaurant.data}>
      <StaffHeader area="Partner" homeHref="/partner" nav={NAV}>
        <AcceptingOrdersSwitch restaurant={restaurant.data} />
      </StaffHeader>
      <main id="main">{children}</main>
    </PartnerProvider>
  );
}

/** Pauses or resumes new orders, for a busy evening or a broken oven. */
function AcceptingOrdersSwitch({ restaurant }: { restaurant: PartnerRestaurant }) {
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: (isAcceptingOrders: boolean) => partnerApi.update({ isAcceptingOrders }),
    onMutate: (isAcceptingOrders) => {
      const previous = queryClient.getQueryData<PartnerRestaurant>(PARTNER_RESTAURANT_KEY);
      queryClient.setQueryData<PartnerRestaurant>(PARTNER_RESTAURANT_KEY, (current) =>
        current ? { ...current, isAcceptingOrders } : current,
      );
      return { previous };
    },
    onError: (error, _value, context) => {
      if (context?.previous) queryClient.setQueryData(PARTNER_RESTAURANT_KEY, context.previous);
      toast.error(errorMessage(error));
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(PARTNER_RESTAURANT_KEY, updated);
      toast(updated.isAcceptingOrders ? 'You are taking orders again.' : 'New orders are paused.');
    },
  });

  return (
    <label className="flex items-center gap-2 text-caption text-white/80">
      <Switch
        checked={restaurant.isAcceptingOrders}
        onCheckedChange={(checked) => toggle.mutate(checked)}
        disabled={toggle.isPending}
        aria-label="Accepting orders"
      />
      <span className="hidden sm:inline">
        {restaurant.isAcceptingOrders ? 'Accepting orders' : 'Paused'}
      </span>
    </label>
  );
}

function ShellSkeleton() {
  return (
    <LoadingRegion label="Loading your restaurant">
      <StaffHeaderSkeleton />
      <div className="mx-auto grid max-w-app gap-4 px-4 py-6 sm:px-6 md:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((column) => (
          <div key={column} className="space-y-3">
            <Skeleton className="h-6 w-32" />
            <Skeleton className="h-40 rounded-card" />
            <Skeleton className="h-40 rounded-card" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}
