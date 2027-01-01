'use client';

import { useQuery } from '@tanstack/react-query';
import { ErrorState } from '@/components/states/states';
import { restaurantsApi } from '@/lib/api/endpoints';
import { RestaurantSkeleton } from './restaurant-skeleton';
import { RestaurantView } from './restaurant-view';
import { Page } from '@/components/layout/page';

/** Used when the server could not load the restaurant: tries again from the browser. */
export function RestaurantFallback({ slug }: { slug: string }) {
  const query = useQuery({
    queryKey: ['restaurant', slug],
    queryFn: () => restaurantsApi.bySlug(slug),
  });
  if (query.isPending) return <RestaurantSkeleton />;
  if (query.isError) {
    return (
      <Page width="narrow">
        <ErrorState
          title="The menu did not load"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </Page>
    );
  }
  return <RestaurantView restaurant={query.data} />;
}
