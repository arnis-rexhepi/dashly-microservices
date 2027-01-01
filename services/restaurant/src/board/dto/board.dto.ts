import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import {
  BOARD_STATUSES,
  MAX_PREP_MINUTES,
  MIN_PREP_MINUTES,
  type BoardStatus,
} from '../../domain/board-rules.js';
import { PageQuery } from '../../common/pagination.js';
import { AddressDto } from '../../restaurants/dto/common.dto.js';

/** Which orders the board shows, and which page of them. */
export class BoardQuery extends PageQuery {
  @ApiPropertyOptional({ enum: ['active', 'history'], default: 'active' })
  @IsOptional()
  @IsIn(['active', 'history'])
  scope: 'active' | 'history' = 'active';
}

export class AcceptOrderDto {
  @ApiProperty({ minimum: MIN_PREP_MINUTES, maximum: MAX_PREP_MINUTES, example: 20 })
  @IsInt()
  @Min(MIN_PREP_MINUTES)
  @Max(MAX_PREP_MINUTES)
  prepTimeMinutes!: number;
}

export class RejectOrderDto {
  @ApiProperty({ example: 'Kitchen is closing early tonight', maxLength: 300 })
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  reason!: string;
}

export class BoardItemDto {
  @ApiProperty({ format: 'uuid' }) menuItemId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() quantity!: number;
  @ApiProperty() unitPrice!: number;
  @ApiPropertyOptional() notes?: string;
}

export class CourierDto {
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['bicycle', 'scooter', 'car'] }) vehicle!: string;
}

/** An order on the restaurant's board. */
export class RestaurantOrderDto {
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({ enum: BOARD_STATUSES }) status!: BoardStatus;
  @ApiProperty() customerName!: string;
  @ApiProperty({ type: () => [BoardItemDto] }) items!: BoardItemDto[];
  @ApiProperty({ description: 'Minor units' }) total!: number;
  @ApiProperty() currency!: string;
  @ApiProperty({ type: () => AddressDto }) deliveryAddress!: AddressDto;
  @ApiProperty({ format: 'date-time' }) placedAt!: string;
  @ApiProperty({ format: 'date-time', description: 'Answer before this or the order is cancelled' })
  respondBy!: string;
  @ApiPropertyOptional({ format: 'date-time' }) readyBy?: string;
  @ApiPropertyOptional({ type: () => CourierDto }) courier?: CourierDto;
  @ApiPropertyOptional() cancellationReason?: string;
}

export class RestaurantOrderPageDto {
  @ApiProperty({ type: () => [RestaurantOrderDto] }) items!: RestaurantOrderDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}
