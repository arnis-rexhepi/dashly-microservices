import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { AddressDto, OpeningHoursDto } from '../../restaurants/dto/common.dto.js';

/**
 * Profile of a new restaurant. Currency is the city's (EUR) and ratings come from
 * customers. The cover photo is uploaded separately, at `POST /partner/restaurant/photo`.
 */
export class CreateRestaurantDto {
  @ApiProperty({ example: 'Qebaptore te Sheshi', minLength: 2, maxLength: 80 })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({
    type: [String],
    example: ['albanian', 'grill'],
    description: 'Lower-case slugs, 1 to 5',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @ArrayUnique()
  @Matches(/^[a-z0-9-]{2,40}$/, { each: true, message: 'each cuisine must be a slug like "pizza"' })
  cuisines!: string[];

  @ApiProperty({ type: () => AddressDto })
  @ValidateNested()
  @Type(() => AddressDto)
  address!: AddressDto;

  @ApiProperty({ minimum: 1, maximum: 3, example: 2 })
  @IsInt()
  @Min(1)
  @Max(3)
  priceLevel!: number;

  @ApiProperty({ description: 'Minor units (cents)', example: 150 })
  @IsInt()
  @Min(0)
  @Max(2_000)
  deliveryFee!: number;

  @ApiProperty({ description: 'Minor units (cents)', example: 800 })
  @IsInt()
  @Min(0)
  @Max(20_000)
  minOrder!: number;

  @ApiProperty({ minimum: 5, maximum: 90, example: 25 })
  @IsInt()
  @Min(5)
  @Max(90)
  prepTimeMinutes!: number;

  @ApiPropertyOptional({
    example: '#7A2E1E',
    description: 'Background colour of the cover when there is no photo',
  })
  @IsOptional()
  @Matches(/^#[0-9A-Fa-f]{6}$/, { message: 'must be a colour like #7A2E1E' })
  coverColor?: string;

  @ApiProperty({ type: () => [OpeningHoursDto] })
  @IsArray()
  @ArrayMaxSize(21)
  @ValidateNested({ each: true })
  @Type(() => OpeningHoursDto)
  openingHours!: OpeningHoursDto[];
}

/** Any profile field, plus the switch that pauses new orders. */
export class UpdateRestaurantDto extends PartialType(CreateRestaurantDto) {
  @ApiPropertyOptional({ description: 'False pauses new orders, for example on a busy night' })
  @IsOptional()
  @IsBoolean()
  isAcceptingOrders?: boolean;
}
