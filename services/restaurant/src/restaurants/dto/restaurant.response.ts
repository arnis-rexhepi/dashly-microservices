import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { ErrorResponse } from '@dashly/node-kit';
import { AddressDto, OpeningHoursDto } from './common.dto.js';

/** A dish as customers see it. */
export class MenuItemDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() description!: string;
  @ApiProperty({ description: 'Minor units (cents): 450 = €4.50' }) price!: number;
  @ApiProperty({ type: String, nullable: true }) imageUrl!: string | null;
  @ApiProperty({ description: 'False while sold out' }) available!: boolean;
  @ApiProperty({ type: [String] }) tags!: string[];
}

/** A menu section with its dishes. */
export class MenuCategoryDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: () => [MenuItemDto] }) items!: MenuItemDto[];
}

/** A restaurant in a list. */
export class RestaurantSummaryDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'qebaptore-te-sheshi' }) slug!: string;
  @ApiProperty() name!: string;
  @ApiProperty() description!: string;
  @ApiProperty({ type: [String], example: ['albanian', 'grill'] }) cuisines!: string[];
  @ApiProperty({ type: () => AddressDto }) address!: AddressDto;
  @ApiProperty({ minimum: 1, maximum: 3 }) priceLevel!: number;
  @ApiProperty({ example: 4.7 }) rating!: number;
  @ApiProperty() ratingCount!: number;
  @ApiProperty({ description: 'Minor units' }) deliveryFee!: number;
  @ApiProperty({ description: 'Minor units' }) minOrder!: number;
  @ApiProperty({ example: 'EUR' }) currency!: string;
  @ApiProperty() prepTimeMinutes!: number;
  @ApiProperty({ example: '#7A2E1E' }) coverColor!: string;
  @ApiProperty({ type: String, nullable: true }) imageUrl!: string | null;
  @ApiProperty() isOpen!: boolean;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) nextOpensAt!: string | null;
  @ApiPropertyOptional({ description: 'Present when lat and lng were given' })
  distanceMeters?: number;
}

/** A restaurant page with opening hours and the menu. */
export class RestaurantDetailDto extends RestaurantSummaryDto {
  @ApiProperty({ type: () => [OpeningHoursDto] }) openingHours!: OpeningHoursDto[];
  @ApiProperty({ type: () => [MenuCategoryDto] }) menu!: MenuCategoryDto[];
}

/** The partner's own restaurant, with the settings only they see. */
export class PartnerRestaurantDto extends RestaurantDetailDto {
  @ApiProperty() isAcceptingOrders!: boolean;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

/** A restaurant as the admin list shows it. */
export class AdminRestaurantDto extends RestaurantSummaryDto {
  @ApiProperty({ format: 'uuid' }) ownerId!: string;
  @ApiProperty() isAcceptingOrders!: boolean;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

/** One page of restaurants. */
export class RestaurantPageDto {
  @ApiProperty({ type: () => [RestaurantSummaryDto] }) items!: RestaurantSummaryDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

/** One page of restaurants for the admin. */
export class AdminRestaurantPageDto {
  @ApiProperty({ type: () => [AdminRestaurantDto] }) items!: AdminRestaurantDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

/** A cuisine with how many restaurants serve it. */
export class CuisineDto {
  @ApiProperty({ example: 'albanian' }) slug!: string;
  @ApiProperty({ example: 'Albanian' }) name!: string;
  @ApiProperty() count!: number;
}

/** The error shape every endpoint uses: node-kit's shared error response, as a class for Swagger. */
export class ErrorDetailDto implements ErrorDetail {
  @ApiProperty({ example: 'validation_failed' }) code!: string;
  @ApiProperty() message!: string;
  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'string' } })
  fields?: Record<string, string>;
  @ApiPropertyOptional() requestId?: string;
}

export class ErrorResponseDto implements ErrorResponse {
  @ApiProperty({ type: () => ErrorDetailDto }) error!: ErrorDetailDto;
}

type ErrorDetail = ErrorResponse['error'];
