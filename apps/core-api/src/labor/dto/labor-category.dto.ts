import {
  MASTER_DATA_TEXT_ERROR_CODES,
  TrimmedNonEmptyString,
} from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import {
  IsString,
  IsOptional,
  IsBoolean,
  IsInt,
  IsNumber,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';

// ── Response DTOs ─────────────────────────────────────────────────────────────

export class LaborCategoryChildDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  description!: string | null;

  @ApiPropertyOptional({ nullable: true })
  sort_order!: number | null;

  @ApiProperty({ format: 'uuid', nullable: true })
  parent_id!: string | null;

  @ApiPropertyOptional({ nullable: true })
  default_hourly_rate!: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Omitted without vehicle_stock.cost.read',
  })
  default_internal_cost_rate?: number | null;

  @ApiProperty()
  is_active!: boolean;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class LaborCategoryResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  description!: string | null;

  @ApiPropertyOptional({ nullable: true })
  sort_order!: number | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  parent_id!: string | null;

  @ApiPropertyOptional({ nullable: true })
  default_hourly_rate!: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Omitted without vehicle_stock.cost.read',
  })
  default_internal_cost_rate?: number | null;

  @ApiProperty()
  is_active!: boolean;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  @ApiProperty({ type: [LaborCategoryChildDto] })
  children!: LaborCategoryChildDto[];
}

export class LaborCategoriesMetaDto {
  @ApiProperty()
  total!: number;

  @ApiProperty()
  topLevelCount!: number;

  @ApiProperty()
  childCount!: number;
}

export class LaborCategoriesResponseDto {
  @ApiProperty({ type: [LaborCategoryResponseDto] })
  data!: LaborCategoryResponseDto[];

  @ApiProperty({ type: () => LaborCategoriesMetaDto })
  meta!: LaborCategoriesMetaDto;
}

export class CreateLaborCategoryDto {
  @ApiProperty({ description: 'Unique name for the labor category' })
  @TrimmedNonEmptyString(120, MASTER_DATA_TEXT_ERROR_CODES)
  name!: string;

  @ApiPropertyOptional({
    description: 'Description of the category',
    type: String,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  description?: string | null;

  @ApiPropertyOptional({ description: 'Sort order for display purposes' })
  @IsOptional()
  @IsInt()
  @Min(0)
  sort_order?: number;

  @ApiPropertyOptional({
    description: 'Parent category ID (max depth: 1 level)',
    format: 'uuid',
    type: String,
    nullable: true,
  })
  @IsOptional()
  @IsUUID()
  parent_id?: string | null;

  @ApiPropertyOptional({
    description: 'Default hourly rate for operations in this category',
    type: Number,
    nullable: true,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  default_hourly_rate?: number | null;

  @ApiPropertyOptional({
    description:
      'Internal cost rate per hour; needs vehicle_stock.cost.read to set',
    type: Number,
    nullable: true,
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99_999_999.99)
  default_internal_cost_rate?: number | null;

  @ApiPropertyOptional({ description: 'Whether the category is active' })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class UpdateLaborCategoryDto extends PartialType(
  CreateLaborCategoryDto,
) {}
