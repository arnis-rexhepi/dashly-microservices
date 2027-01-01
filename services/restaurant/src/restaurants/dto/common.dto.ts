import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

/** A point on the map. */
export class GeoPointDto {
  @ApiProperty({ example: 42.6608, minimum: -90, maximum: 90 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  lat!: number;

  @ApiProperty({ example: 21.1641, minimum: -180, maximum: 180 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  lng!: number;
}

/** A street address with its position on the map. */
export class AddressDto {
  @ApiProperty({ example: 'Rr. Garibaldi 8, Prishtinë', maxLength: 200 })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  line!: string;

  @ApiProperty({ type: () => GeoPointDto })
  @ValidateNested()
  @Type(() => GeoPointDto)
  location!: GeoPointDto;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string;
}

/** One opening span in Prishtina local time. */
export class OpeningHoursDto {
  @ApiProperty({ description: '0 = Sunday … 6 = Saturday', minimum: 0, maximum: 6, example: 1 })
  @IsInt()
  @Min(0)
  @Max(6)
  day!: number;

  @ApiProperty({ example: '10:00', pattern: 'HH:MM' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'must be a time like 09:30' })
  open!: string;

  @ApiProperty({
    example: '23:00',
    description:
      'Earlier than `open` means after midnight; `24:00` with `open` 00:00 means all day.',
  })
  @Matches(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/, { message: 'must be a time like 23:30 or 24:00' })
  close!: string;
}
