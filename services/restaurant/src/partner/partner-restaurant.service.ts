import { Inject, Injectable } from '@nestjs/common';
import { AppError, type AuthUser, type OutboxWriter } from '@dashly/node-kit';
import type { ResponseCache } from '../cache/response-cache.js';
import type { Clock } from '../common/clock.js';
import { toChanges } from '../common/changes.js';
import { CLOCK, DATABASE, OUTBOX_WRITER, RESPONSE_CACHE } from '../common/tokens.js';
import type { Database } from '../db/client.js';
import { isUniqueViolation } from '../db/errors.js';
import { refreshSearchDocument } from '../db/search-document.js';
import { coverColorFor } from '../domain/cover-color.js';
import { slugify } from '../domain/text.js';
import type { PhotoUpload } from '../media/photo-upload.js';
import { Photos } from '../media/photos.js';
import type { PartnerRestaurantDto } from '../restaurants/dto/restaurant.response.js';
import { MenuRepository } from '../restaurants/menu.repository.js';
import { ownRestaurant } from '../restaurants/own-restaurant.js';
import {
  RestaurantRepository,
  type RestaurantChanges,
} from '../restaurants/restaurant.repository.js';
import { toPartnerView, type RestaurantRecord } from '../restaurants/restaurant-view.js';
import type { CreateRestaurantDto, UpdateRestaurantDto } from './dto/restaurant.dto.js';

/** A partner's own restaurant profile. */
@Injectable()
export class PartnerRestaurantService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly restaurants: RestaurantRepository,
    private readonly menus: MenuRepository,
    @Inject(OUTBOX_WRITER) private readonly outbox: OutboxWriter,
    @Inject(RESPONSE_CACHE) private readonly cache: ResponseCache,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly photos: Photos,
  ) {}

  /** The caller's restaurant with its full menu, or 404 before they created one. */
  async getMine(user: AuthUser): Promise<PartnerRestaurantDto> {
    const restaurant = await ownRestaurant(this.restaurants, user.id);
    return this.view(restaurant);
  }

  /** Creates the caller's restaurant and announces it with `restaurant.created`. */
  async create(
    user: AuthUser,
    body: CreateRestaurantDto,
    requestId?: string,
  ): Promise<PartnerRestaurantDto> {
    if (await this.restaurants.findByOwner(user.id)) throw restaurantExists();

    let restaurant: RestaurantRecord | undefined;
    // Two partners can pick the same name at the same moment; the loser of that
    // race simply tries the next free slug.
    for (let attempt = 0; attempt < 3 && !restaurant; attempt++) {
      try {
        restaurant = await this.db.transaction(async (tx) => {
          const created = await this.restaurants.insert(
            {
              ownerId: user.id,
              slug: freeSlug(
                slugify(body.name),
                await this.restaurants.slugsLike(slugify(body.name), tx),
              ),
              name: body.name.trim(),
              description: body.description?.trim() ?? '',
              cuisines: body.cuisines,
              addressLine: body.address.line.trim(),
              lat: body.address.location.lat,
              lng: body.address.location.lng,
              priceLevel: body.priceLevel,
              deliveryFee: body.deliveryFee,
              minOrder: body.minOrder,
              prepTimeMinutes: body.prepTimeMinutes,
              coverColor: body.coverColor ?? coverColorFor(body.name),
              openingHours: body.openingHours.map(({ day, open, close }) => ({ day, open, close })),
            },
            tx,
          );
          await refreshSearchDocument(tx, created.id);
          await this.outbox.enqueue(
            tx,
            'restaurant.created',
            {
              restaurantId: created.id,
              ownerId: created.ownerId,
              name: created.name,
              address: {
                line: created.addressLine,
                location: { lat: created.lat, lng: created.lng },
              },
            },
            { correlationId: created.id, requestId },
          );
          return created;
        });
      } catch (err) {
        if (isUniqueViolation(err, 'restaurants_owner_id_unique')) throw restaurantExists();
        if (!isUniqueViolation(err, 'restaurants_slug_unique') || attempt === 2) throw err;
      }
    }
    await this.cache.invalidateAll();
    return this.view(restaurant as RestaurantRecord);
  }

  /** Updates the profile; the slug stays the same so shared links keep working. */
  async update(user: AuthUser, body: UpdateRestaurantDto): Promise<PartnerRestaurantDto> {
    const input = toChanges(body);
    const changes: RestaurantChanges = {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.description !== undefined ? { description: input.description.trim() } : {}),
      ...(input.cuisines !== undefined ? { cuisines: input.cuisines } : {}),
      ...(input.address !== undefined
        ? {
            addressLine: input.address.line.trim(),
            lat: input.address.location.lat,
            lng: input.address.location.lng,
          }
        : {}),
      ...(input.priceLevel !== undefined ? { priceLevel: input.priceLevel } : {}),
      ...(input.deliveryFee !== undefined ? { deliveryFee: input.deliveryFee } : {}),
      ...(input.minOrder !== undefined ? { minOrder: input.minOrder } : {}),
      ...(input.prepTimeMinutes !== undefined ? { prepTimeMinutes: input.prepTimeMinutes } : {}),
      ...(input.coverColor !== undefined ? { coverColor: input.coverColor } : {}),
      ...(input.openingHours !== undefined
        ? { openingHours: input.openingHours.map(({ day, open, close }) => ({ day, open, close })) }
        : {}),
      ...(input.isAcceptingOrders !== undefined
        ? { isAcceptingOrders: input.isAcceptingOrders }
        : {}),
    };

    const restaurant = await this.db.transaction(async (tx) => {
      const current = await ownRestaurant(this.restaurants, user.id, tx);
      const updated = await this.restaurants.update(current.id, changes, tx);
      await refreshSearchDocument(tx, updated.id);
      return updated;
    });
    await this.cache.invalidateAll();
    return this.view(restaurant);
  }

  /** Stores a new cover photo and shows it on the restaurant; the old one is deleted. */
  async setPhoto(user: AuthUser, upload: PhotoUpload): Promise<PartnerRestaurantDto> {
    // Fail with 404 before doing any image work for a partner without a restaurant.
    const current = await ownRestaurant(this.restaurants, user.id);
    const url = await this.photos.store(current.id, 'cover', upload);
    return this.replacePhoto(user, url);
  }

  /** Takes the cover photo off; the cover colour shows instead. */
  removePhoto(user: AuthUser): Promise<PartnerRestaurantDto> {
    return this.replacePhoto(user, null);
  }

  /**
   * Points the restaurant at a new photo (or none), then deletes the file it
   * replaced. The search document holds only text, so it needs no rebuild.
   */
  private async replacePhoto(
    user: AuthUser,
    imageUrl: string | null,
  ): Promise<PartnerRestaurantDto> {
    const restaurant = await this.photos.replace(imageUrl, async () => {
      const saved = await this.db.transaction(async (tx) => {
        const { id, imageUrl: previous } = await ownRestaurant(this.restaurants, user.id, tx);
        const record = await this.restaurants.update(id, { imageUrl }, tx);
        return { record, previous };
      });
      await this.cache.invalidateAll();
      return saved;
    });
    return this.view(restaurant);
  }

  private async view(restaurant: RestaurantRecord): Promise<PartnerRestaurantDto> {
    const { categories, items } = await this.menus.findMenu(restaurant.id);
    return toPartnerView(restaurant, categories, items, this.clock.now());
  }
}

function restaurantExists(): AppError {
  return AppError.conflict(
    'restaurant_exists',
    'You already have a restaurant. Edit it instead of creating a new one.',
  );
}

/** The base slug if free, otherwise the first free "-2", "-3", ... variant. */
export function freeSlug(base: string, taken: readonly string[]): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
}
