import { AppError } from '@dashly/node-kit';
import type { Executor } from '../db/client.js';
import type { RestaurantRepository } from './restaurant.repository.js';
import type { RestaurantRecord } from './restaurant-view.js';

/** The error a partner gets before creating their restaurant. */
export function noRestaurantYet(): AppError {
  return new AppError(404, 'restaurant_not_found', 'You have not created your restaurant yet.');
}

/** The caller's own restaurant. Every partner route starts here, which is what enforces ownership. */
export async function ownRestaurant(
  repo: RestaurantRepository,
  ownerId: string,
  tx?: Executor,
): Promise<RestaurantRecord> {
  const restaurant = await repo.findByOwner(ownerId, tx);
  if (!restaurant) throw noRestaurantYet();
  return restaurant;
}
