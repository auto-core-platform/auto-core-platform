import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  Max,
  Min,
} from 'class-validator';
import {
  MASTER_DATA_TEXT_ERROR_CODES,
  TrimmedNonEmptyString,
} from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import { IsInt32 } from '../../common/decorators/is-int32.decorator.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BayKind } from '@prisma/client';

const BAY_NAME_MAX_LENGTH = 60;

function parseOptionalBoolean(value: unknown): unknown {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return value;
}

function parseOptionalNumber(value: unknown): unknown {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return Number(value);
}

/** Optional fields shared by create and update. */
class BayOptionsDto {
  @ApiPropertyOptional({ enum: BayKind })
  @IsOptional()
  @IsEnum(BayKind)
  kind?: BayKind;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ minimum: 0, maximum: 9999 })
  @IsOptional()
  @IsInt32(0, 9999)
  sortOrder?: number;
}

export class CreateBayDto extends BayOptionsDto {
  @ApiProperty()
  @TrimmedNonEmptyString(BAY_NAME_MAX_LENGTH, MASTER_DATA_TEXT_ERROR_CODES)
  name!: string;
}

export class UpdateBayDto extends BayOptionsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @TrimmedNonEmptyString(BAY_NAME_MAX_LENGTH, MASTER_DATA_TEXT_ERROR_CODES)
  name?: string;
}

export class ListBaysQueryDto {
  @ApiPropertyOptional({
    description: 'Include inactive bays when true',
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalBoolean(value as unknown))
  @IsBoolean()
  includeInactive?: boolean;

  @ApiPropertyOptional({ description: 'Page number (1-based)', minimum: 1 })
  @IsOptional()
  @Transform(({ value }) => parseOptionalNumber(value as unknown))
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    description: 'Items per page',
    minimum: 1,
    maximum: 100,
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalNumber(value as unknown))
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class BayResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: BayKind })
  kind!: BayKind;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty()
  sortOrder!: number;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class BaysListMetaDto {
  @ApiProperty()
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  limit!: number;

  @ApiProperty()
  totalPages!: number;
}

export class BaysListResponseDto {
  @ApiProperty({ type: [BayResponseDto] })
  data!: BayResponseDto[];

  @ApiProperty({ type: BaysListMetaDto })
  meta!: BaysListMetaDto;
}

export class BayDeleteResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: true })
  deleted!: true;
}

export class BayDeactivationImpactDto {
  @ApiProperty({
    description:
      'Open orders (scheduled, intake, in progress) planned on the bay that would lose their bay row',
  })
  openOrders!: number;
}
