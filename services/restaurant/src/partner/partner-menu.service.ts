import { Inject, Injectable } from '@nestjs/common';
import { AppError, type AuthUser } from '@dashly/node-kit';
import type { ResponseCache } from '../cache/response-cache.js';
import { toChanges } from '../common/changes.js';
import { DATABASE, RESPONSE_CACHE } from '../common/tokens.js';
import type { Database, Executor } from '../db/client.js';
import type { MenuCategoryRow, MenuItemRow } from '../db/schema.js';
import { refreshSearchDocument } from '../db/search-document.js';
import type { PhotoUpload } from '../media/photo-upload.js';
import { Photos } from '../media/photos.js';
import { MenuRepository, type MenuItemChanges } from '../restaurants/menu.repository.js';
import { ownRestaurant } from '../restaurants/own-restaurant.js';
import { RestaurantRepository } from '../restaurants/restaurant.repository.js';
import type {
  CreateCategoryDto,
  CreateMenuItemDto,
  MenuCategoryResponseDto,
  MenuItemResponseDto,
  UpdateCategoryDto,
  UpdateMenuItemDto,
} from './dto/menu.dto.js';

/**
 * Menu editing for partners. Every change runs in a transaction that starts by
 * loading the caller's own restaurant and only touches rows of that restaurant;
 * another restaurant's ids simply are not found (404). The search document is
 * rebuilt in the same transaction, and public caches are dropped after commit.
 */
@Injectable()
export class PartnerMenuService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly restaurants: RestaurantRepository,
    private readonly menus: MenuRepository,
    @Inject(RESPONSE_CACHE) private readonly cache: ResponseCache,
    private readonly photos: Photos,
  ) {}

  /** Adds a category to the caller's menu, at the end unless a position is given. */
  async createCategory(user: AuthUser, body: CreateCategoryDto): Promise<MenuCategoryResponseDto> {
    const category = await this.inOwnRestaurant(user, async (restaurantId, tx) =>
      this.menus.insertCategory(
        {
          restaurantId,
          name: body.name.trim(),
          position: body.position ?? (await this.menus.nextCategoryPosition(restaurantId, tx)),
        },
        tx,
      ),
    );
    return toCategoryView(category);
  }

  /** Renames or moves one of the caller's categories. */
  async updateCategory(
    user: AuthUser,
    id: string,
    body: UpdateCategoryDto,
  ): Promise<MenuCategoryResponseDto> {
    const changes = toChanges(body);
    const category = await this.inOwnRestaurant(user, async (restaurantId, tx) => {
      await this.requireCategory(restaurantId, id, tx);
      return this.menus.updateCategory(
        id,
        {
          ...(changes.name !== undefined ? { name: changes.name.trim() } : {}),
          ...(changes.position !== undefined ? { position: changes.position } : {}),
        },
        tx,
      );
    });
    return toCategoryView(category);
  }

  /** Deletes an empty category; dishes must be moved or deleted first so nothing disappears by accident. */
  async deleteCategory(user: AuthUser, id: string): Promise<void> {
    await this.inOwnRestaurant(user, async (restaurantId, tx) => {
      await this.requireCategory(restaurantId, id, tx);
      if ((await this.menus.countItemsInCategory(id, tx)) > 0) {
        throw AppError.conflict(
          'category_not_empty',
          'Move or delete the dishes in this category first.',
        );
      }
      await this.menus.deleteCategory(id, tx);
    });
  }

  /** Adds a dish to one of the caller's categories, at the end unless a position is given. */
  async createItem(user: AuthUser, body: CreateMenuItemDto): Promise<MenuItemResponseDto> {
    const item = await this.inOwnRestaurant(user, async (restaurantId, tx) => {
      await this.requireCategoryField(restaurantId, body.categoryId, tx);
      const [created] = await this.menus.insertItems(
        [
          {
            restaurantId,
            categoryId: body.categoryId,
            name: body.name.trim(),
            description: body.description?.trim() ?? '',
            price: body.price,
            available: body.available ?? true,
            tags: body.tags ?? [],
            position: body.position ?? (await this.menus.nextItemPosition(body.categoryId, tx)),
          },
        ],
        tx,
      );
      if (!created) throw new Error('insert returned no row');
      return created;
    });
    return toItemView(item);
  }

  /** Changes a dish of the caller's menu; a new category must be on the same menu. */
  async updateItem(
    user: AuthUser,
    id: string,
    body: UpdateMenuItemDto,
  ): Promise<MenuItemResponseDto> {
    const input = toChanges(body);
    const item = await this.inOwnRestaurant(user, async (restaurantId, tx) => {
      await this.requireItem(restaurantId, id, tx);
      if (input.categoryId !== undefined)
        await this.requireCategoryField(restaurantId, input.categoryId, tx);
      const changes: MenuItemChanges = {
        ...input,
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.description !== undefined ? { description: input.description.trim() } : {}),
      };
      return this.menus.updateItem(id, changes, tx);
    });
    return toItemView(item);
  }

  /** Deletes a dish and, once that is saved, its stored photo. */
  async deleteItem(user: AuthUser, id: string): Promise<void> {
    const deleted = await this.inOwnRestaurant(user, async (restaurantId, tx) => {
      const item = await this.requireItem(restaurantId, id, tx);
      await this.menus.deleteItem(id, tx);
      return item;
    });
    await this.photos.discard(deleted.imageUrl);
  }

  /** Stores a new photo for a dish; the old one is deleted. */
  async setItemPhoto(
    user: AuthUser,
    id: string,
    upload: PhotoUpload,
  ): Promise<MenuItemResponseDto> {
    // Check the dish is the caller's before doing any image work.
    const restaurant = await ownRestaurant(this.restaurants, user.id);
    await this.requireItem(restaurant.id, id, this.db);
    const url = await this.photos.store(restaurant.id, 'dish', upload);
    return this.replaceItemPhoto(user, id, url);
  }

  /** Takes a dish's photo off. */
  removeItemPhoto(user: AuthUser, id: string): Promise<MenuItemResponseDto> {
    return this.replaceItemPhoto(user, id, null);
  }

  /** Points a dish at a new photo (or none), then deletes the file it replaced. */
  private async replaceItemPhoto(
    user: AuthUser,
    id: string,
    imageUrl: string | null,
  ): Promise<MenuItemResponseDto> {
    const item = await this.photos.replace(imageUrl, () =>
      this.inOwnRestaurant(user, async (restaurantId, tx) => {
        const { imageUrl: previous } = await this.requireItem(restaurantId, id, tx);
        const record = await this.menus.updateItem(id, { imageUrl }, tx);
        return { record, previous };
      }),
    );
    return toItemView(item);
  }

  /** Runs a menu change for the caller's restaurant and keeps search and caches in step. */
  private async inOwnRestaurant<T>(
    user: AuthUser,
    change: (restaurantId: string, tx: Executor) => Promise<T>,
  ): Promise<T> {
    const result = await this.db.transaction(async (tx) => {
      const restaurant = await ownRestaurant(this.restaurants, user.id, tx);
      const value = await change(restaurant.id, tx);
      await this.menus.touchRestaurant(restaurant.id, tx);
      await refreshSearchDocument(tx, restaurant.id);
      return value;
    });
    await this.cache.invalidateAll();
    return result;
  }

  private async requireCategory(
    restaurantId: string,
    id: string,
    tx: Executor,
  ): Promise<MenuCategoryRow> {
    const category = await this.menus.findCategory(restaurantId, id, tx);
    if (!category) throw AppError.notFound('Menu category');
    return category;
  }

  /** A category named in the body: a wrong id is a field error, not a missing page. */
  private async requireCategoryField(
    restaurantId: string,
    id: string,
    tx: Executor,
  ): Promise<void> {
    if (!(await this.menus.findCategory(restaurantId, id, tx))) {
      throw AppError.validation({
        categoryId: 'is not a category of your menu',
      });
    }
  }

  private async requireItem(restaurantId: string, id: string, tx: Executor): Promise<MenuItemRow> {
    const item = await this.menus.findItem(restaurantId, id, tx);
    if (!item) throw AppError.notFound('Menu item');
    return item;
  }
}

function toCategoryView(category: MenuCategoryRow): MenuCategoryResponseDto {
  return { id: category.id, name: category.name, position: category.position };
}

function toItemView(item: MenuItemRow): MenuItemResponseDto {
  return {
    id: item.id,
    categoryId: item.categoryId,
    name: item.name,
    description: item.description,
    price: item.price,
    imageUrl: item.imageUrl,
    available: item.available,
    tags: item.tags,
    position: item.position,
  };
}
