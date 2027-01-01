import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { AppError } from '@dashly/node-kit';
import { Public } from '../common/auth.js';
import type { Page } from '../common/pagination.js';
import {
  CuisineDto,
  ErrorResponseDto,
  RestaurantDetailDto,
  RestaurantPageDto,
  type RestaurantSummaryDto,
} from '../restaurants/dto/restaurant.response.js';
import { CatalogService } from './catalog.service.js';
import { ListRestaurantsQuery } from './dto/list-restaurants.query.js';

const SLUG = /^[a-z0-9-]{1,80}$/;

/** Public restaurant browsing. */
@ApiTags('restaurants')
@Public()
@Controller('restaurants')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  /** Searches and lists restaurants. */
  @Get()
  @ApiOkResponse({ type: RestaurantPageDto })
  @ApiUnprocessableEntityResponse({ type: ErrorResponseDto })
  list(@Query() query: ListRestaurantsQuery): Promise<Page<RestaurantSummaryDto>> {
    return this.catalog.list(query);
  }

  /** Lists cuisines with how many restaurants serve each. */
  @Get('cuisines')
  @ApiOkResponse({ type: [CuisineDto] })
  cuisines(): Promise<CuisineDto[]> {
    return this.catalog.cuisines();
  }

  /** Returns one restaurant with its opening hours and menu. */
  @Get(':slug')
  @ApiOkResponse({ type: RestaurantDetailDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  detail(@Param('slug') slug: string): Promise<RestaurantDetailDto> {
    if (!SLUG.test(slug)) throw AppError.notFound('Restaurant');
    return this.catalog.detail(slug);
  }
}
