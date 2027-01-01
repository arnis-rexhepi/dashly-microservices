import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '@dashly/node-kit';
import type { Clock } from '../common/clock.js';
import { CLOCK } from '../common/tokens.js';
import { buildQuote, type Quote } from '../domain/quote.js';
import { MenuRepository } from '../restaurants/menu.repository.js';
import { RestaurantRepository } from '../restaurants/restaurant.repository.js';
import type { QuoteRequestDto } from './dto/quote.dto.js';

/** Prices orders for the order service, always from the live menu and never from the cache. */
@Injectable()
export class QuotesService {
  constructor(
    private readonly restaurants: RestaurantRepository,
    private readonly menus: MenuRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Prices a basket with the restaurant's current menu, fees and opening hours. */
  async quote(request: QuoteRequestDto): Promise<Quote> {
    const restaurant = await this.restaurants.findById(request.restaurantId);
    if (!restaurant)
      throw new AppError(404, 'restaurant_not_found', 'This restaurant does not exist.');
    const items = await this.menus.findItemsByIds([
      ...new Set(request.items.map((item) => item.menuItemId)),
    ]);
    return buildQuote(restaurant, items, request.items, this.clock.now());
  }
}
