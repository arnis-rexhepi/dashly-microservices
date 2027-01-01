import { Module } from '@nestjs/common';
import { RestaurantsModule } from '../restaurants/restaurants.module.js';
import { AdminController } from './admin.controller.js';

/** Admin-only views. */
@Module({
  imports: [RestaurantsModule],
  controllers: [AdminController],
})
export class AdminModule {}
