import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { RestaurantFallback } from '@/components/restaurant/restaurant-fallback';
import { RestaurantView } from '@/components/restaurant/restaurant-view';
import { isApiError } from '@/lib/api/errors';
import { getRestaurant } from '@/lib/api/server';
import type { RestaurantDetail } from '@/lib/api/types';
import { cuisineLabel } from '@/lib/restaurants';

type Props = { params: Promise<{ slug: string }> };

/** Loads the restaurant, turning "not found" into the 404 page and other failures into null. */
async function load(slug: string): Promise<RestaurantDetail | null> {
  try {
    return await getRestaurant(slug);
  } catch (error) {
    if (isApiError(error) && error.status === 404) notFound();
    return null;
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const restaurant = await load(slug);
  if (!restaurant) return { title: 'Restaurant' };
  const cuisines = restaurant.cuisines.map(cuisineLabel).join(', ');
  const description = `${restaurant.description} ${cuisines} in Prishtina, delivered by Dashly.`;
  return {
    title: restaurant.name,
    description,
    alternates: { canonical: `/r/${restaurant.slug}` },
    openGraph: {
      title: `${restaurant.name} · Dashly`,
      description,
      images: restaurant.imageUrl ? [restaurant.imageUrl] : undefined,
    },
  };
}

/** A restaurant's page with its full menu. Rendered on the server for speed and search engines. */
export default async function RestaurantPage({ params }: Props) {
  const { slug } = await params;
  const restaurant = await load(slug);
  if (!restaurant) return <RestaurantFallback slug={slug} />;
  return <RestaurantView restaurant={restaurant} />;
}
