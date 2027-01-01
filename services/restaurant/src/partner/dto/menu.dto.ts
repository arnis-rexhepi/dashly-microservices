import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateCategoryDto {
  @ApiProperty({ example: 'From the grill', maxLength: 60 })
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name!: string;

  @ApiPropertyOptional({ description: 'Lower comes first; defaults to the end of the menu' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  position?: number;
}

export class UpdateCategoryDto extends PartialType(CreateCategoryDto) {}

/** A new dish. Its photo is uploaded separately, at `POST /partner/menu/items/:id/photo`. */
export class CreateMenuItemDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  categoryId!: string;

  @ApiProperty({ example: 'Qebapa, 10 pieces', maxLength: 100 })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @ApiProperty({ description: 'Minor units (cents): 450 = €4.50', example: 450 })
  @IsInt()
  @Min(0)
  @Max(100_000)
  price!: number;

  @ApiPropertyOptional({ description: 'False marks the dish as sold out', default: true })
  @IsOptional()
  @IsBoolean()
  available?: boolean;

  @ApiPropertyOptional({ type: [String], example: ['popular', 'spicy'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @ArrayUnique()
  @Matches(/^[a-z0-9-]{2,30}$/, {
    each: true,
    message: 'each tag must be a slug like "vegetarian"',
  })
  tags?: string[];

  @ApiPropertyOptional({ description: 'Lower comes first; defaults to the end of the category' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  position?: number;
}

export class UpdateMenuItemDto extends PartialType(CreateMenuItemDto) {}

export class MenuCategoryResponseDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() position!: number;
}

export class MenuItemResponseDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) categoryId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() description!: string;
  @ApiProperty() price!: number;
  @ApiProperty({ type: String, nullable: true }) imageUrl!: string | null;
  @ApiProperty() available!: boolean;
  @ApiProperty({ type: [String] }) tags!: string[];
  @ApiProperty() position!: number;
}
