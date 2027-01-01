import { Module } from '@nestjs/common';
import { MenuRepository } from './menu.repository.js';
import { RestaurantRepository } from './restaurant.repository.js';

/** Data access for restaurants and menus, shared by the feature modules. */
@Module({
  providers: [RestaurantRepository, MenuRepository],
  exports: [RestaurantRepository, MenuRepository],
})
export class RestaurantsModule {}
