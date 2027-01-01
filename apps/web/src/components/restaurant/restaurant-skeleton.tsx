import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';

/** Same shape as the restaurant page: cover, name and facts, dish cards and the bag. */
export function RestaurantSkeleton() {
  return (
    <LoadingRegion label="Loading the menu">
      <div className="mx-auto max-w-7xl px-4 pt-4 sm:px-6 sm:pt-6">
        <Skeleton className="h-52 rounded-hero sm:h-85" />
        <div className="space-y-3 pt-6">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-10 w-72 sm:h-12" />
          <Skeleton className="h-5 w-full max-w-xl" />
          <div className="flex flex-wrap gap-2 pt-2">
            {[0, 1, 2, 3].map((fact) => (
              <Skeleton key={fact} className="h-8 w-28 rounded-full" />
            ))}
          </div>
        </div>
        <div className="grid gap-8 py-10 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="space-y-4">
            <Skeleton className="h-8 w-44" />
            <div className="grid gap-3 md:grid-cols-2">
              {[0, 1, 2, 3].map((dish) => (
                <Skeleton key={dish} className="h-36 rounded-card" />
              ))}
            </div>
          </div>
          <Skeleton className="hidden h-72 rounded-card lg:block" />
        </div>
      </div>
    </LoadingRegion>
  );
}
