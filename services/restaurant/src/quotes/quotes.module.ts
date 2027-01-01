import { Module } from '@nestjs/common';
import { RestaurantsModule } from '../restaurants/restaurants.module.js';
import { QuotesController } from './quotes.controller.js';
import { QuotesService } from './quotes.service.js';

/** Order pricing for the order service. */
@Module({
  imports: [RestaurantsModule],
  controllers: [QuotesController],
  providers: [QuotesService],
})
export class QuotesModule {}
