import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsDefined,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const LABOR_PACKAGE_ITEM_TYPES = ['LABOR', 'PART', 'TEXT'] as const;
export type LaborPackageItemTypeValue =
  (typeof LABOR_PACKAGE_ITEM_TYPES)[number];

export const MAX_PACKAGE_ITEMS = 100;

// ── Request DTOs ──────────────────────────────────────────────────────────────

export class LaborPackageItemInputDto {
  @ApiProperty({ enum: LABOR_PACKAGE_ITEM_TYPES })
  @IsEnum(LABOR_PACKAGE_ITEM_TYPES)
  type!: LaborPackageItemTypeValue;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsUUID()
  laborOperationId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  catalogItemId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: 80,
    description: 'Labor operation code; used when no id is given.',
  })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  @MaxLength(80)
  laborOperationCode?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: 120,
    description: 'Part SKU; used when no id is given.',
  })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  @MaxLength(120)
  catalogItemSku?: string | null;

  @ApiPropertyOptional({ maxLength: 500, nullable: true })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiProperty({
    minimum: 0,
    description: 'Hours for labor, pieces for parts.',
  })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(99999)
  quantity!: number;

  @ApiPropertyOptional({ minimum: 0, nullable: true })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999)
  unitPrice?: number | null;
}

export class LaborPackageVersionInputDto {
  @ApiProperty({ example: '2026-01-01' })
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  validFrom!: string;

  @ApiPropertyOptional({ example: '2026-12-31', nullable: true })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  validTo?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    minimum: 0,
    description: 'Fixed net price; null prices the package from its lines.',
  })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999)
  fixedPriceNet?: number | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 80 })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  @MaxLength(80)
  fitMake?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 80 })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  @MaxLength(80)
  fitModel?: string | null;

  @ApiPropertyOptional({ nullable: true, minimum: 1900, maximum: 2200 })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsInt()
  @Min(1900)
  @Max(2200)
  fitYearFrom?: number | null;

  @ApiPropertyOptional({ nullable: true, minimum: 1900, maximum: 2200 })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsInt()
  @Min(1900)
  @Max(2200)
  fitYearTo?: number | null;

  @ApiProperty({ type: [LaborPackageItemInputDto] })
  @IsArray()
  @ArrayMaxSize(MAX_PACKAGE_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => LaborPackageItemInputDto)
  items!: LaborPackageItemInputDto[];
}

export class LaborPackageMetaDto {
  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsInt()
  makeBrandId?: number | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 2000 })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  @MaxLength(2000)
  description?: string | null;
}

export class CreateLaborPackageDto extends LaborPackageMetaDto {
  @ApiProperty({ maxLength: 40 })
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  code!: string;

  @ApiProperty({ maxLength: 120 })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ type: LaborPackageVersionInputDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => LaborPackageVersionInputDto)
  version!: LaborPackageVersionInputDto;
}

export class UpdateLaborPackageDto extends LaborPackageMetaDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ListLaborPackagesQueryDto {
  @ApiPropertyOptional({ description: 'Matches code or name.' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  search?: string;

  @ApiPropertyOptional({ description: 'Include inactive packages.' })
  @IsOptional()
  @Matches(/^(true|false)$/)
  includeInactive?: string;

  @ApiPropertyOptional({ description: 'Page size (1-200, default 100).' })
  @IsOptional()
  @Matches(/^\d{1,3}$/)
  limit?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Cursor from the previous page.',
  })
  @IsOptional()
  @IsUUID()
  cursor?: string;
}

export class ApplicableLaborPackagesQueryDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  vehicleId!: string;

  @ApiPropertyOptional({
    description: 'Every word matches code or name; an exact code comes first.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  search?: string;

  @ApiPropertyOptional({
    description: 'Number of fitting packages to skip (next page).',
  })
  @IsOptional()
  @Matches(/^\d{1,6}$/)
  offset?: string;
}

// ── Response DTOs ─────────────────────────────────────────────────────────────

export class LaborPackageItemResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: LABOR_PACKAGE_ITEM_TYPES })
  type!: LaborPackageItemTypeValue;

  @ApiProperty()
  sort_order!: number;

  @ApiPropertyOptional({ nullable: true })
  description!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  labor_operation_id!: string | null;

  @ApiPropertyOptional({ nullable: true })
  labor_operation_code!: string | null;

  @ApiPropertyOptional({ nullable: true })
  catalog_item_id!: string | null;

  @ApiPropertyOptional({ nullable: true })
  catalog_item_sku!: string | null;

  @ApiProperty({ description: 'Decimal string.' })
  quantity!: string;

  @ApiPropertyOptional({ nullable: true, description: 'Decimal string.' })
  unit_price!: string | null;
}

export class LaborPackageVersionResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  version!: number;

  @ApiProperty({ example: '2026-01-01' })
  valid_from!: string;

  @ApiPropertyOptional({ nullable: true, example: '2026-12-31' })
  valid_to!: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Decimal string.' })
  fixed_price_net!: string | null;

  @ApiPropertyOptional({ nullable: true })
  fit_make!: string | null;

  @ApiPropertyOptional({ nullable: true })
  fit_model!: string | null;

  @ApiPropertyOptional({ nullable: true })
  fit_year_from!: number | null;

  @ApiPropertyOptional({ nullable: true })
  fit_year_to!: number | null;

  @ApiProperty({ type: [LaborPackageItemResponseDto] })
  items!: LaborPackageItemResponseDto[];
}

export class LaborPackageResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  make_brand_id!: number | null;

  @ApiPropertyOptional({ nullable: true })
  make_brand_name!: string | null;

  @ApiPropertyOptional({ nullable: true })
  description!: string | null;

  @ApiProperty()
  is_active!: boolean;

  @ApiProperty({ type: [LaborPackageVersionResponseDto] })
  versions!: LaborPackageVersionResponseDto[];
}

export class LaborPackageListResponseDto {
  @ApiProperty({ type: [LaborPackageResponseDto] })
  items!: LaborPackageResponseDto[];

  @ApiProperty({ nullable: true, type: String })
  nextCursor!: string | null;
}

export class ApplicableLaborPackageDto {
  @ApiProperty({ format: 'uuid' })
  package_id!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ format: 'uuid' })
  version_id!: string;

  @ApiProperty()
  version!: number;

  @ApiPropertyOptional({ nullable: true, description: 'Decimal string.' })
  fixed_price_net!: string | null;
}

export class ApplicableLaborPackagesResponseDto {
  @ApiProperty({ type: [ApplicableLaborPackageDto] })
  items!: ApplicableLaborPackageDto[];

  @ApiProperty({
    description: 'More fitting packages exist; load them with offset.',
  })
  hasMore!: boolean;
}
