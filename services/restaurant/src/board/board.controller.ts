import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { AuthUser } from '@dashly/node-kit';
import { CurrentUser, Roles } from '../common/auth.js';
import type { Page } from '../common/pagination.js';
import { RequestId } from '../common/request-id.js';
import { UuidParam } from '../common/uuid-param.js';
import { ErrorResponseDto } from '../restaurants/dto/restaurant.response.js';
import { BoardService } from './board.service.js';
import {
  AcceptOrderDto,
  BoardQuery,
  RejectOrderDto,
  RestaurantOrderDto,
  RestaurantOrderPageDto,
} from './dto/board.dto.js';

/** The partner's order board. */
@ApiTags('partner')
@ApiBearerAuth()
@ApiForbiddenResponse({ type: ErrorResponseDto })
@ApiNotFoundResponse({ type: ErrorResponseDto })
@Roles('restaurant')
@Controller('partner/orders')
export class BoardController {
  constructor(private readonly board: BoardService) {}

  /** Lists active orders (new, preparing, ready) or the history. */
  @Get()
  @ApiOkResponse({ type: RestaurantOrderPageDto })
  list(
    @CurrentUser() user: AuthUser,
    @Query() query: BoardQuery,
  ): Promise<Page<RestaurantOrderDto>> {
    return this.board.list(user, query);
  }

  /** Accepts a new order with a preparation time. */
  @Post(':orderId/accept')
  @HttpCode(200)
  @ApiOkResponse({ type: RestaurantOrderDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: '`invalid_order_state`' })
  @ApiUnprocessableEntityResponse({ type: ErrorResponseDto })
  accept(
    @CurrentUser() user: AuthUser,
    @Param('orderId', new UuidParam('Order')) orderId: string,
    @Body() body: AcceptOrderDto,
    @RequestId() requestId: string,
  ): Promise<RestaurantOrderDto> {
    return this.board.accept(user, orderId, body.prepTimeMinutes, requestId);
  }

  /** Rejects a new order with a reason the customer will see. */
  @Post(':orderId/reject')
  @HttpCode(200)
  @ApiOkResponse({ type: RestaurantOrderDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: '`invalid_order_state`' })
  @ApiUnprocessableEntityResponse({ type: ErrorResponseDto })
  reject(
    @CurrentUser() user: AuthUser,
    @Param('orderId', new UuidParam('Order')) orderId: string,
    @Body() body: RejectOrderDto,
    @RequestId() requestId: string,
  ): Promise<RestaurantOrderDto> {
    return this.board.reject(user, orderId, body.reason, requestId);
  }

  /** Marks an order in preparation as ready for pickup. */
  @Post(':orderId/ready')
  @HttpCode(200)
  @ApiOkResponse({ type: RestaurantOrderDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: '`invalid_order_state`' })
  ready(
    @CurrentUser() user: AuthUser,
    @Param('orderId', new UuidParam('Order')) orderId: string,
    @RequestId() requestId: string,
  ): Promise<RestaurantOrderDto> {
    return this.board.ready(user, orderId, requestId);
  }
}
