import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsBoolean,
  IsNumber,
  IsUUID,
  Min,
  Max,
  IsArray,
  ValidateNested,
  IsInt,
  IsIn,
  Matches,
  ArrayMaxSize,
  IsDateString,
  ValidateIf,
} from 'class-validator';
import {
  LABOR_BULK_RATE_MODES,
  type LaborBulkRateMode,
} from '../labor-bulk-rate.helpers.js';
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type, Transform } from 'class-transformer';
import {
  LABOR_TIME_AMBIGUITIES,
  LABOR_TIME_SOURCES,
  type LaborTimeAmbiguity,
  type LaborTimeSource,
} from '../labor-resolve.helpers.js';
import { LaborTimeCandidateDto } from './labor-time-candidate.dto.js';

function trimIfString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

function parseOptionalBoolean(value: unknown): unknown {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}

function parseOptionalNumber(value: unknown): unknown {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return Number(value);
}

export class LaborOperationFitmentDto {
  @ApiProperty({ description: 'Vehicle make' })
  @IsString()
  @IsNotEmpty()
  make!: string;

  @ApiProperty({ description: 'Vehicle model' })
  @IsString()
  @IsNotEmpty()
  model!: string;

  @ApiPropertyOptional({ description: 'Year from (inclusive)' })
  @IsOptional()
  @IsInt()
  yearFrom?: number;

  @ApiPropertyOptional({ description: 'Year to (inclusive)' })
  @IsOptional()
  @IsInt()
  yearTo?: number;

  @ApiPropertyOptional({ description: 'Engine code' })
  @IsOptional()
  @IsString()
  engineCode?: string;
}

export class CreateLaborOperationDto {
  @ApiProperty({ description: 'Unique operation code' })
  @Transform(({ value }) => trimIfString(value as unknown))
  @IsString()
  @IsNotEmpty()
  code!: string;

  @ApiProperty({ description: 'Operation description' })
  @Transform(({ value }) => trimIfString(value as unknown))
  @IsString()
  @IsNotEmpty()
  description!: string;

  @ApiProperty({
    description: 'Standard allocated work hours (>= 0)',
    minimum: 0,
  })
  @IsNumber()
  @Min(0)
  standardAw!: number;

  @ApiProperty({ description: 'Hourly rate (> 0)', minimum: 0.01 })
  @IsNumber()
  @Min(0.01)
  hourlyRate!: number;

  @ApiPropertyOptional({
    description:
      'Internal cost per hour of this operation (overrides category default for cost tracking); needs vehicle_stock.cost.read to set',
    type: Number,
    nullable: true,
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99_999_999.99)
  internalCost?: number | null;

  @ApiPropertyOptional({
    description:
      'Net fixed price of the operation instead of time x rate; 0 = free of charge, null = no fixed price',
    type: Number,
    nullable: true,
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99_999_999.99)
  fixedPriceNet?: number | null;

  @ApiPropertyOptional({
    description:
      'A customer with an active price group pays time x group rate instead of the fixed price; default false',
  })
  @IsOptional()
  @IsBoolean()
  fixedPriceFollowsPriceGroup?: boolean;

  @ApiPropertyOptional({ description: 'Category ID', format: 'uuid' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ description: 'Active status', default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    description: 'Fitments for this operation',
    type: [LaborOperationFitmentDto],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LaborOperationFitmentDto)
  fitments?: LaborOperationFitmentDto[];
}

export class UpdateLaborOperationDto extends PartialType(
  CreateLaborOperationDto,
) {}

export class ListLaborOperationsQueryDto {
  @ApiPropertyOptional({
    description: 'Search term matching code or description',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'Filter by category ID', format: 'uuid' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({
    description: 'Only operations of this make (and make-less ones)',
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalNumber(value as unknown))
  @IsInt()
  makeBrandId?: number;

  @ApiPropertyOptional({ description: 'Filter by active status' })
  @IsOptional()
  @Transform(({ value }) => parseOptionalBoolean(value as unknown))
  @IsBoolean()
  isActive?: boolean;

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

  @ApiPropertyOptional({
    description: 'Sort field',
    enum: ['code', 'description', 'standardAw', 'hourlyRate', 'createdAt'],
  })
  @IsOptional()
  @IsIn(['code', 'description', 'standardAw', 'hourlyRate', 'createdAt'])
  sortField?:
    'code' | 'description' | 'standardAw' | 'hourlyRate' | 'createdAt';

  @ApiPropertyOptional({ description: 'Sort direction', enum: ['asc', 'desc'] })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDirection?: 'asc' | 'desc';
}

export class BulkLaborOperationRateDto {
  @ApiPropertyOptional({
    description: 'How the new rate is built; default SET',
    enum: LABOR_BULK_RATE_MODES,
  })
  @IsOptional()
  @IsIn(LABOR_BULK_RATE_MODES)
  mode?: LaborBulkRateMode;

  @ApiPropertyOptional({
    description: 'New hourly rate (> 0); required for SET',
    minimum: 0.01,
  })
  @ValidateIf((dto: BulkLaborOperationRateDto) => (dto.mode ?? 'SET') === 'SET')
  @IsNumber()
  @Min(0.01)
  hourlyRate?: number;

  @ApiPropertyOptional({
    description: 'Change in percent; required for PERCENT',
  })
  @ValidateIf((dto: BulkLaborOperationRateDto) => dto.mode === 'PERCENT')
  @IsNumber()
  @Min(-99)
  @Max(1000)
  percent?: number;

  @ApiPropertyOptional({ description: 'Change in EUR; required for AMOUNT' })
  @ValidateIf((dto: BulkLaborOperationRateDto) => dto.mode === 'AMOUNT')
  @IsNumber()
  @Min(-100000)
  @Max(100000)
  amount?: number;

  @ApiPropertyOptional({
    description:
      'Current rates to change. Omitted: only the most frequent (standard) rate',
    type: [Number],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsNumber({}, { each: true })
  @Max(100_000_000, { each: true })
  includeRates?: number[];

  @ApiPropertyOptional({
    description: 'First day of the new rate (YYYY-MM-DD); default today',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString()
  validFrom?: string;

  @ApiPropertyOptional({
    description: 'Also change the selling rate of the labor categories',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  includeCategories?: boolean;

  @ApiPropertyOptional({
    description: 'Only active operations of this category',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({
    description: 'Only active operations matching code or description',
  })
  @IsOptional()
  @Transform(({ value }) => trimIfString(value as unknown))
  @IsString()
  search?: string;

  @ApiPropertyOptional({
    description: 'When true, only count the affected operations',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}

export class BulkLaborRateGroupDto {
  @ApiProperty()
  oldRate!: number;

  @ApiProperty()
  newRate!: number;

  @ApiProperty()
  operationCount!: number;

  @ApiProperty()
  categoryCount!: number;

  @ApiProperty({ description: 'Whether this rate is part of the change' })
  selected!: boolean;
}

export class BulkLaborOperationRateResponseDto {
  @ApiProperty({ description: 'Operations matched by the filter' })
  count!: number;

  @ApiProperty({
    description: 'Selected operations whose rate changes',
  })
  changedCount!: number;

  @ApiProperty({
    description: 'Matched operations with a fixed price; they are left alone',
  })
  skippedFixedPriceCount!: number;

  @ApiProperty({ description: 'Selected categories whose rate changes' })
  categoryCount!: number;

  @ApiProperty({
    description: 'Earlier plans for that day that this change replaces',
  })
  plannedCount!: number;

  @ApiProperty({ description: 'First day of the new rate (YYYY-MM-DD)' })
  validFrom!: string;

  @ApiProperty({ type: Number, nullable: true })
  standardRate!: number | null;

  @ApiProperty({ type: [BulkLaborRateGroupDto] })
  groups!: BulkLaborRateGroupDto[];

  @ApiProperty({ description: 'False for a preview' })
  applied!: boolean;
}

// -- Response DTOs ----------------------------------------------------------

export class LaborOperationCategoryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;
}

export class LaborOperationFitmentResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  make!: string;

  @ApiProperty()
  model!: string;

  @ApiPropertyOptional({ nullable: true })
  yearFrom!: number | null;

  @ApiPropertyOptional({ nullable: true })
  yearTo!: number | null;

  @ApiPropertyOptional({ nullable: true })
  engineCode!: string | null;
}

export class LaborOperationResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  standardAw!: number;

  @ApiProperty()
  hourlyRate!: number;

  @ApiPropertyOptional({ nullable: true })
  internalCost!: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Null = no fixed price, 0 = free of charge',
  })
  fixedPriceNet!: number | null;

  @ApiProperty()
  fixedPriceFollowsPriceGroup!: boolean;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  categoryId!: string | null;

  @ApiPropertyOptional({
    type: () => LaborOperationCategoryDto,
    nullable: true,
  })
  category!: LaborOperationCategoryDto | null;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({ type: [LaborOperationFitmentResponseDto] })
  fitments!: LaborOperationFitmentResponseDto[];

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class PaginatedLaborOperationsMetaDto {
  @ApiProperty()
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  limit!: number;

  @ApiProperty()
  totalPages!: number;
}

export class PaginatedLaborOperationsResponseDto {
  @ApiProperty({ type: [LaborOperationResponseDto] })
  data!: LaborOperationResponseDto[];

  @ApiProperty({ type: () => PaginatedLaborOperationsMetaDto })
  meta!: PaginatedLaborOperationsMetaDto;
}

export class SoftDeleteResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  isActive!: boolean;
}

export class LaborOperationSearchItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  standardAw!: number;

  @ApiProperty({
    description:
      'Standard time in hours: standardAw × minutes per AW / 60, the same conversion as catalog labor lines',
  })
  standardHours!: number;

  @ApiProperty()
  hourlyRate!: number;

  @ApiPropertyOptional({
    description: 'Fixed price of the operation; absent without one',
  })
  fixedPriceNet?: number;

  @ApiProperty({ type: String, nullable: true })
  categoryName!: string | null;
}

export class LaborOperationSearchMetaDto {
  @ApiProperty()
  total!: number;

  @ApiProperty()
  limit!: number;
}

export class LaborOperationSearchResponseDto {
  @ApiProperty({ type: [LaborOperationSearchItemDto] })
  data!: LaborOperationSearchItemDto[];

  @ApiProperty({ type: () => LaborOperationSearchMetaDto })
  meta!: LaborOperationSearchMetaDto;
}

export class ResolveLaborOperationQueryDto {
  @ApiPropertyOptional({ description: 'Vehicle that selects the fitment time' })
  @IsOptional()
  @IsString()
  vehicleId?: string;

  @ApiPropertyOptional({
    description: 'Customer whose price group selects the hourly rate',
  })
  @IsOptional()
  @IsString()
  customerId?: string;

  @ApiPropertyOptional({
    description:
      'Service date (YYYY-MM-DD) that selects the price-group rate; default today',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;
}

export class ResolvedLaborOperationResponseDto {
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Null when the time is ambiguous',
  })
  standardAw!: number | null;
  @ApiProperty({ type: Number, nullable: true })
  standardHours!: number | null;
  @ApiProperty() hourlyRate!: number;
  @ApiPropertyOptional({
    description:
      'Fixed price that applies to this customer; absent when time x rate applies',
  })
  fixedPriceNet?: number;
  @ApiProperty({ enum: LABOR_TIME_SOURCES })
  timeSource!: LaborTimeSource;
  @ApiProperty({ enum: ['PRICE_GROUP', 'OPERATION'] })
  rateSource!: 'PRICE_GROUP' | 'OPERATION';
  @ApiProperty({ enum: LABOR_TIME_AMBIGUITIES, required: false })
  ambiguityReason?: LaborTimeAmbiguity;
  @ApiProperty({ type: () => [LaborTimeCandidateDto], required: false })
  candidates?: LaborTimeCandidateDto[];
}
