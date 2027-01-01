'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { LayoutGrid, Search, X } from 'lucide-react';
import Image from 'next/image';
import { useEffect, useMemo, useState } from 'react';
import { EmptyState, ErrorState, PlateMark } from '@/components/states/states';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { LoadingRegion } from '@/components/ui/skeleton';
import { FilterChip } from '@/components/ui/chip';
import { restaurantsApi } from '@/lib/api/endpoints';
import type { Cuisine, Paginated, RestaurantSort, RestaurantSummary } from '@/lib/api/types';
import { formatMoney } from '@/lib/format/money';
import { useDebouncedValue } from '@/lib/hooks';
import {
  BROWSE_PAGE_SIZE,
  SORT_OPTIONS,
  cuisineLabel,
  cuisinePhoto,
  isSortOption,
} from '@/lib/restaurants';
import { cn } from '@/lib/utils';
import { RestaurantCard, RestaurantCardSkeleton } from './restaurant-card';
import { Pagination } from '@/components/ui/pagination';
import { CourierTeaser } from '@/components/brand/courier-teaser';

export interface BrowseFilters {
  q: string;
  cuisine: string;
  openNow: boolean;
  sort: RestaurantSort;
  page: number;
}

function sameFilters(a: BrowseFilters, b: BrowseFilters): boolean {
  return (
    a.q === b.q &&
    a.cuisine === b.cuisine &&
    a.openNow === b.openNow &&
    a.sort === b.sort &&
    a.page === b.page
  );
}

function toSearch(filters: BrowseFilters): string {
  const params = new URLSearchParams();
  if (filters.q) params.set('q', filters.q);
  if (filters.cuisine) params.set('cuisine', filters.cuisine);
  if (filters.openNow) params.set('open', '1');
  if (filters.sort !== 'recommended') params.set('sort', filters.sort);
  if (filters.page > 1) params.set('page', String(filters.page));
  const search = params.toString();
  return search ? `?${search}` : '';
}

/** Search, filters and the restaurant grid on the home page. */
export function RestaurantBrowser({
  initialFilters,
  initialResults,
  initialCuisines,
}: {
  initialFilters: BrowseFilters;
  initialResults: Paginated<RestaurantSummary> | null;
  initialCuisines: Cuisine[] | null;
}) {
  const [filters, setFilters] = useState(initialFilters);
  const [searchText, setSearchText] = useState(initialFilters.q);
  const debouncedSearch = useDebouncedValue(searchText.trim(), 250);

  // Typing only updates the query once the person pauses.
  const activeFilters = useMemo(
    () => (debouncedSearch === filters.q ? filters : { ...filters, q: debouncedSearch, page: 1 }),
    [filters, debouncedSearch],
  );

  const isInitial = sameFilters(activeFilters, initialFilters);
  const results = useQuery({
    queryKey: ['restaurants', activeFilters],
    queryFn: ({ signal }) =>
      restaurantsApi.list(
        {
          q: activeFilters.q || undefined,
          cuisine: activeFilters.cuisine || undefined,
          openNow: activeFilters.openNow,
          sort: activeFilters.sort,
          page: activeFilters.page,
          pageSize: BROWSE_PAGE_SIZE,
        },
        signal,
      ),
    initialData: isInitial && initialResults ? initialResults : undefined,
    placeholderData: keepPreviousData,
  });

  const cuisines = useQuery({
    queryKey: ['cuisines'],
    queryFn: restaurantsApi.cuisines,
    initialData: initialCuisines ?? undefined,
    staleTime: 5 * 60_000,
  });

  // Keep the address bar in step with the filters so results can be shared and reloaded.
  useEffect(() => {
    const next = `${window.location.pathname}${toSearch(activeFilters)}`;
    if (next !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, '', next);
    }
  }, [activeFilters]);

  const update = (patch: Partial<BrowseFilters>) =>
    setFilters((current) => ({ ...current, q: debouncedSearch, page: 1, ...patch }));

  const clearAll = () => {
    setSearchText('');
    setFilters({ q: '', cuisine: '', openNow: false, sort: 'recommended', page: 1 });
  };

  const data = results.data;
  const hasFilters = Boolean(activeFilters.q || activeFilters.cuisine || activeFilters.openNow);
  const totalPages = data
    ? Math.max(1, Math.ceil(data.total / (data.pageSize || BROWSE_PAGE_SIZE)))
    : 1;

  return (
    <>
      <Hero
        restaurants={initialResults?.items ?? null}
        searchText={searchText}
        onSearchChange={setSearchText}
      />

      <CuisineRail
        cuisines={cuisines.data ?? []}
        loading={cuisines.isPending}
        selected={filters.cuisine}
        onSelect={(cuisine) => update({ cuisine })}
      />

      <section
        aria-labelledby="results-heading"
        className="mx-auto max-w-7xl scroll-mt-20 px-4 pt-12 sm:px-6"
        id="restaurants"
      >
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 id="results-heading" className="text-2xl font-bold sm:text-3xl">
              {activeFilters.cuisine ? cuisineLabel(activeFilters.cuisine) : 'All restaurants'}
              {activeFilters.q ? (
                <span className="font-semibold text-ink-muted"> matching “{activeFilters.q}”</span>
              ) : null}
            </h2>
            {data ? (
              <p className="mt-1 text-sm text-ink-muted tabular-nums" aria-live="polite">
                {data.total} {data.total === 1 ? 'place' : 'places'} delivering to you
              </p>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <FilterChip
              pressed={filters.openNow}
              onClick={() => update({ openNow: !filters.openNow })}
            >
              <span
                aria-hidden="true"
                className={cn('size-2 rounded-full', filters.openNow ? 'bg-white' : 'bg-success')}
              />
              Open now
            </FilterChip>
            <label htmlFor="restaurant-sort" className="sr-only">
              Sort by
            </label>
            <Select
              id="restaurant-sort"
              options={SORT_OPTIONS}
              value={filters.sort}
              onValueChange={(sort) => {
                if (isSortOption(sort)) update({ sort });
              }}
              size="sm"
              align="end"
              className="w-auto font-semibold"
            />
          </div>
        </div>

        {results.isPending ? (
          <LoadingRegion
            label="Loading restaurants"
            className="grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3"
          >
            {Array.from({ length: 6 }, (_, index) => (
              <RestaurantCardSkeleton key={index} />
            ))}
          </LoadingRegion>
        ) : results.isError && !data ? (
          <ErrorState
            title="Restaurants did not load"
            error={results.error}
            onRetry={() => void results.refetch()}
            retrying={results.isFetching}
          />
        ) : data && data.items.length === 0 ? (
          <EmptyState
            illustration={<PlateMark />}
            title={
              activeFilters.openNow && !activeFilters.q
                ? 'Every kitchen like this is closed right now'
                : 'Nothing matches that yet'
            }
            description={
              activeFilters.openNow
                ? 'Include closed restaurants to plan an order for later.'
                : 'Try a shorter search, another cuisine, or browse everything.'
            }
            action={
              activeFilters.openNow ? (
                <Button variant="secondary" onClick={() => update({ openNow: false })}>
                  Show closed restaurants too
                </Button>
              ) : hasFilters ? (
                <Button variant="secondary" onClick={clearAll}>
                  Clear filters
                </Button>
              ) : null
            }
          />
        ) : data ? (
          <>
            <div
              className={cn(
                'grid gap-x-6 gap-y-10 transition-opacity duration-150 sm:grid-cols-2 lg:grid-cols-3',
                results.isPlaceholderData && 'opacity-60',
              )}
            >
              {data.items.map((restaurant, index) => (
                <RestaurantCard key={restaurant.id} restaurant={restaurant} priority={index < 3} />
              ))}
            </div>
            <Pagination
              className="mt-12 justify-center"
              page={activeFilters.page}
              totalPages={totalPages}
              onPageChange={(page) => setFilters({ ...activeFilters, page })}
            />
          </>
        ) : null}
      </section>
    </>
  );
}

/** A row of round cuisine photos; picking one filters the list. */
function CuisineRail({
  cuisines,
  loading,
  selected,
  onSelect,
}: {
  cuisines: Cuisine[];
  loading: boolean;
  selected: string;
  onSelect: (slug: string) => void;
}) {
  return (
    <section aria-labelledby="cuisine-heading" className="mx-auto max-w-7xl px-4 pt-12 sm:px-6">
      <h2 id="cuisine-heading" className="text-xl font-bold sm:text-2xl">
        What are you craving?
      </h2>
      <div
        role="group"
        aria-label="Cuisine"
        // The padding leaves room for the selection ring and hover zoom, which a
        // scrolling row would otherwise clip.
        className="-mx-4 mt-3 flex gap-3 overflow-x-auto px-4 pt-2 pb-2 [scrollbar-width:none] sm:-mx-6 sm:gap-4 sm:px-6"
      >
        <CuisineButton label="All" active={!selected} onClick={() => onSelect('')}>
          <span className="grid size-full place-items-center bg-sunken text-ink">
            <LayoutGrid className="size-6 stroke-[1.75]" aria-hidden="true" />
          </span>
        </CuisineButton>
        {loading
          ? Array.from({ length: 8 }, (_, index) => (
              <span
                key={index}
                className="flex w-19 shrink-0 flex-col items-center gap-2"
                aria-hidden="true"
              >
                <span className="skeleton size-18 rounded-full" />
                <span className="skeleton h-3.5 w-12" />
              </span>
            ))
          : withPhotos(cuisines, selected).map(({ cuisine, photo }) => {
              const active = selected === cuisine.slug;
              return (
                <CuisineButton
                  key={cuisine.slug}
                  label={cuisine.name}
                  active={active}
                  onClick={() => onSelect(active ? '' : cuisine.slug)}
                >
                  {photo ? (
                    <Image src={photo} alt="" fill sizes="72px" className="object-cover" />
                  ) : (
                    <span className="grid size-full place-items-center bg-brand-soft text-lg font-bold text-brand-ink">
                      {cuisine.name.charAt(0)}
                    </span>
                  )}
                </CuisineButton>
              );
            })}
      </div>
    </section>
  );
}

/**
 * The cuisines worth a circle: those with their own photo, busiest first. A
 * cuisine picked from a shared link stays visible even without a photo.
 */
function withPhotos(cuisines: Cuisine[], selected: string) {
  return cuisines
    .map((cuisine) => ({ cuisine, photo: cuisinePhoto(cuisine.slug) }))
    .filter(({ cuisine, photo }) => photo !== null || cuisine.slug === selected)
    .sort((a, b) => b.cuisine.count - a.cuisine.count);
}

function CuisineButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className="group flex w-19 shrink-0 flex-col items-center gap-2 rounded-input focus-visible:outline-offset-4"
    >
      <span
        className={cn(
          'relative size-18 overflow-hidden rounded-full ring-offset-2 transition-[box-shadow,transform] duration-150 group-hover:scale-[1.04]',
          active ? 'ring-3 ring-brand' : 'ring-0',
        )}
      >
        {children}
      </span>
      <span
        className={cn(
          'max-w-full truncate text-caption font-semibold',
          active ? 'text-ink' : 'text-ink-muted group-hover:text-ink',
        )}
      >
        {label}
      </span>
    </button>
  );
}

/** The opening band: headline, search and a few live numbers from the city. */
function Hero({
  restaurants,
  searchText,
  onSearchChange,
}: {
  restaurants: RestaurantSummary[] | null;
  searchText: string;
  onSearchChange: (value: string) => void;
}) {
  const stats = useMemo(() => {
    if (!restaurants || restaurants.length === 0) return null;
    const open = restaurants.filter((restaurant) => restaurant.isOpen);
    const fastest = Math.min(...restaurants.map((restaurant) => restaurant.prepTimeMinutes));
    const cheapestFee = Math.min(...restaurants.map((restaurant) => restaurant.deliveryFee));
    return { open: open.length, total: restaurants.length, fastest, cheapestFee };
  }, [restaurants]);

  return (
    <section className="mx-auto max-w-7xl px-4 pt-4 sm:px-6 sm:pt-6">
      <div className="relative grid grid-cols-1 overflow-hidden rounded-hero bg-ink text-white md:grid-cols-[1.1fr_1fr]">
        <div className="relative z-10 min-w-0 px-6 py-10 sm:px-12 sm:py-14 lg:px-14 lg:py-16">
          <h1 className="text-4xl font-bold sm:text-5xl lg:text-6xl">
            Qebapa off the square. <span className="text-brand">Byrek at seven.</span>
          </h1>
          <p className="mt-5 max-w-md text-lg leading-relaxed text-white/70">
            Order from the city’s grills, bakeries and late-night kitchens, then follow your courier
            on the map until the doorbell rings.
          </p>

          <form
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              document.getElementById('restaurants')?.scrollIntoView({ behavior: 'smooth' });
            }}
            className="mt-8 flex max-w-lg items-center gap-2 rounded-full bg-surface p-1 pl-4 text-ink"
          >
            <Search className="size-5 shrink-0 stroke-[2] text-ink-muted" aria-hidden="true" />
            <label htmlFor="restaurant-search" className="sr-only">
              Search restaurants and dishes
            </label>
            <input
              id="restaurant-search"
              type="search"
              value={searchText}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder="Try “flija”"
              autoComplete="off"
              className="h-control min-w-0 flex-1 bg-transparent text-base placeholder:text-ink-faint focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {searchText ? (
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => onSearchChange('')}
                aria-label="Clear search"
                className="text-ink-muted hover:text-ink"
              >
                <X />
              </Button>
            ) : null}
            <Button type="submit" className="shrink-0">
              Find food
            </Button>
          </form>

          {stats ? (
            <ul className="mt-7 flex flex-wrap gap-x-5 gap-y-2 text-sm text-white/60 tabular-nums">
              <li>
                <span className="font-semibold text-white">{stats.open}</span> of {stats.total}{' '}
                kitchens open now
              </li>
              <li>
                Delivery from{' '}
                <span className="font-semibold text-white">
                  {stats.cheapestFee === 0 ? 'free' : formatMoney(stats.cheapestFee)}
                </span>
              </li>
              <li>
                Ready in <span className="font-semibold text-white">{stats.fastest} min</span>
              </li>
            </ul>
          ) : null}
        </div>

        <div className="relative min-h-64 md:min-h-full" aria-hidden="true">
          <Image
            src="/images/hero/table.jpg"
            alt=""
            fill
            priority
            sizes="(min-width: 768px) 50vw, 100vw"
            className="object-cover"
          />
          {/* Fade the photo into the dark panel so the two read as one surface. */}
          <div className="absolute inset-0 bg-linear-to-t from-ink/75 to-transparent to-60% md:-left-1 md:bg-linear-to-r md:from-ink md:from-1% md:via-ink/55 md:via-18% md:to-transparent md:to-50%" />
          <CourierTeaser minutes={4} className="absolute bottom-5 left-5 sm:bottom-8 sm:left-8" />
        </div>
      </div>
    </section>
  );
}
