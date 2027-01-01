import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PageQuery } from '../../common/pagination.js';
import { SORT_OPTIONS, type SortOption } from '../../domain/ranking.js';

/** Query string flags arrive as text; anything other than true/false fails validation. */
const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

/** Filters, sort and page of `GET /restaurants`. Public lists use smaller pages than the admin ones. */
export class ListRestaurantsQuery extends PageQuery {
  @ApiPropertyOptional({
    description: 'Search in names, cuisines, dishes and descriptions',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ example: 'pizza' })
  @IsOptional()
  @Matches(/^[a-z0-9-]{1,40}$/, { message: 'must be a cuisine slug like "pizza"' })
  cuisine?: string;

  @ApiPropertyOptional({ description: 'Only restaurants open right now' })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  openNow?: boolean;

  @ApiPropertyOptional({ enum: SORT_OPTIONS, default: 'recommended' })
  @IsOptional()
  @IsIn(SORT_OPTIONS)
  sort: SortOption = 'recommended';

  @ApiPropertyOptional({ description: 'Your latitude, for distances', minimum: -90, maximum: 90 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  lat?: number;

  @ApiPropertyOptional({
    description: 'Your longitude, for distances',
    minimum: -180,
    maximum: 180,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  lng?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  override pageSize: number = 20;
}
