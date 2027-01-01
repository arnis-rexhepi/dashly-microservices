import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module.js';
import { RestaurantsModule } from '../restaurants/restaurants.module.js';
import { PartnerMenuController } from './partner-menu.controller.js';
import { PartnerMenuService } from './partner-menu.service.js';
import { PartnerRestaurantController } from './partner-restaurant.controller.js';
import { PartnerRestaurantService } from './partner-restaurant.service.js';

/** The partner area: restaurant profile, menu editing and photos. */
@Module({
  imports: [RestaurantsModule, MediaModule],
  controllers: [PartnerRestaurantController, PartnerMenuController],
  providers: [PartnerRestaurantService, PartnerMenuService],
})
export class PartnerModule {}
