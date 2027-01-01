import { RestaurantBrowser, type BrowseFilters } from '@/components/restaurant/restaurant-browser';
import { getCuisines, getRestaurants, tryRead } from '@/lib/api/server';
import { BROWSE_PAGE_SIZE, isSortOption } from '@/lib/restaurants';

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Home: browse Prishtina restaurants. Rendered on the server so it is fast and indexable. */
export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const sort = first(params.sort);
  const filters: BrowseFilters = {
    q: first(params.q)?.slice(0, 80) ?? '',
    cuisine: first(params.cuisine) ?? '',
    openNow: first(params.open) === '1',
    sort: isSortOption(sort) ? sort : 'recommended',
    page: Math.max(1, Number.parseInt(first(params.page) ?? '1', 10) || 1),
  };

  const [restaurants, cuisines] = await Promise.all([
    tryRead(() =>
      getRestaurants({
        q: filters.q || undefined,
        cuisine: filters.cuisine || undefined,
        openNow: filters.openNow,
        sort: filters.sort,
        page: filters.page,
        pageSize: BROWSE_PAGE_SIZE,
      }),
    ),
    tryRead(getCuisines),
  ]);

  return (
    <RestaurantBrowser
      initialFilters={filters}
      initialResults={restaurants}
      initialCuisines={cuisines}
    />
  );
}
