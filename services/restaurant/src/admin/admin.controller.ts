import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiForbiddenResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/auth.js';
import type { Clock } from '../common/clock.js';
import { PageQuery, type Page } from '../common/pagination.js';
import { CLOCK } from '../common/tokens.js';
import {
  AdminRestaurantPageDto,
  ErrorResponseDto,
  type AdminRestaurantDto,
} from '../restaurants/dto/restaurant.response.js';
import { RestaurantRepository } from '../restaurants/restaurant.repository.js';
import { toAdminView } from '../restaurants/restaurant-view.js';

/** Admin views of restaurants. */
@ApiTags('admin')
@ApiBearerAuth()
@ApiForbiddenResponse({ type: ErrorResponseDto })
@Roles('admin')
@Controller('admin/restaurants')
export class AdminController {
  constructor(
    private readonly restaurants: RestaurantRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Lists every restaurant with its owner and whether it takes orders. */
  @Get()
  @ApiOkResponse({ type: AdminRestaurantPageDto })
  async list(@Query() query: PageQuery): Promise<Page<AdminRestaurantDto>> {
    const { rows, total } = await this.restaurants.list(query.page, query.pageSize);
    const now = this.clock.now();
    return {
      items: rows.map((row) => toAdminView(row, now)),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }
}
