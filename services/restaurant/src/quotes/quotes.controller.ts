import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Public } from '../common/auth.js';
import { InternalTokenGuard } from '../common/internal-token.guard.js';
import type { Quote } from '../domain/quote.js';
import { QuoteRequestDto } from './dto/quote.dto.js';
import { QuotesService } from './quotes.service.js';

/**
 * Service-to-service pricing used by the order service. The gateway never routes
 * `/internal/...`, and the shared internal key is still required, so a customer
 * token alone is not enough. Left out of the public OpenAPI document.
 * Contract: docs/architecture.md.
 */
@ApiExcludeController()
@Public()
@UseGuards(InternalTokenGuard)
@Controller('internal/quotes')
export class QuotesController {
  constructor(private readonly quotes: QuotesService) {}

  /** Prices an order: 200 with lines, 404 `restaurant_not_found`, 422 `restaurant_closed` or `item_unavailable`. */
  @Post()
  @HttpCode(200)
  quote(@Body() body: QuoteRequestDto): Promise<Quote> {
    return this.quotes.quote(body);
  }
}
