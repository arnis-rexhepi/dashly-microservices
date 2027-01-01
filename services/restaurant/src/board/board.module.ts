import { Module } from '@nestjs/common';
import { RestaurantsModule } from '../restaurants/restaurants.module.js';
import { BoardEventsHandler } from './board-events.handler.js';
import { BoardController } from './board.controller.js';
import { BoardRepository } from './board.repository.js';
import { BoardService } from './board.service.js';

/** The restaurant order board and the events that feed it. */
@Module({
  imports: [RestaurantsModule],
  controllers: [BoardController],
  providers: [BoardService, BoardRepository, BoardEventsHandler],
  exports: [BoardEventsHandler],
})
export class BoardModule {}
