import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  Matches,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { LoanerVehicleStatus } from '@prisma/client';
import {
  MAX_LOANER_DAILY_RATE_CENTS,
  MaxLoanerDailyRate,
} from '../loaner-limits.js';

function trimIfString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

function parseOptionalBoolean(value: unknown): unknown {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return value;
}

export class CreateLoanerVehicleDto {
  @ApiProperty()
  @IsUUID()
  vehicleId!: string;

  @ApiProperty()
  @Transform(({ value }) => trimIfString(value as unknown))
  @IsString()
  @IsNotEmpty()
  displayName!: string;

  @ApiPropertyOptional({ enum: LoanerVehicleStatus })
  @IsOptional()
  @IsEnum(LoanerVehicleStatus)
  status?: LoanerVehicleStatus;

  @ApiPropertyOptional({
    maximum: MAX_LOANER_DAILY_RATE_CENTS,
    description: 'Incl. VAT.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @MaxLoanerDailyRate()
  dailyRateCents?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  insuranceNote?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    format: 'date',
    description: 'Last day of the insurance cover, YYYY-MM-DD.',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  insuranceValidUntil?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateLoanerVehicleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => trimIfString(value as unknown))
  @IsString()
  @IsNotEmpty()
  displayName?: string;

  @ApiPropertyOptional({ enum: LoanerVehicleStatus })
  @IsOptional()
  @IsEnum(LoanerVehicleStatus)
  status?: LoanerVehicleStatus;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    maximum: MAX_LOANER_DAILY_RATE_CENTS,
    description: 'Incl. VAT.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @MaxLoanerDailyRate()
  dailyRateCents?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  insuranceNote?: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Tank size in litres.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(300)
  tankLiters?: number | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    format: 'date',
    description: 'Last day of the insurance cover, YYYY-MM-DD.',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  insuranceValidUntil?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @ApiPropertyOptional({
    description:
      'After a return the vehicle waits in PREPARATION until it is set back to AVAILABLE.',
  })
  @IsOptional()
  @IsBoolean()
  prepareAfterReturn?: boolean;
}

export class ListLoanerVehiclesQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => parseOptionalBoolean(value as unknown))
  @IsBoolean()
  includeInactive?: boolean;
}

export class LoanerAvailabilityQueryDto {
  @ApiProperty({ format: 'date-time' })
  @IsISO8601()
  from!: string;

  @ApiProperty({ format: 'date-time' })
  @IsISO8601()
  to!: string;

  @ApiPropertyOptional({
    description:
      'Evaluation timestamp for overdue HANDED_OVER loans that block availability outside their planned window.',
    format: 'date-time',
  })
  @IsOptional()
  @IsISO8601()
  asOf?: string;
}

export class LoanerOpenOrderPeriodDto {
  @ApiProperty()
  orderNumber!: string;

  @ApiProperty()
  from!: Date;

  @ApiPropertyOptional({ description: 'Missing: no known end.' })
  to?: Date;
}

export class LoanerPickerlDto {
  @ApiProperty({ description: 'Sticker month, YYYY-MM.' })
  dueMonth!: string;

  @ApiProperty({
    format: 'date',
    description: 'Last tolerated day; no hand-over after it.',
  })
  latestValidUntil!: string;
}

export class LoanerVehicleResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  siteId!: string;

  @ApiProperty()
  vehicleId!: string;

  @ApiProperty()
  displayName!: string;

  @ApiProperty({ enum: LoanerVehicleStatus })
  status!: LoanerVehicleStatus;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Incl. VAT.',
  })
  dailyRateCents?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  insuranceNote?: string | null;

  @ApiProperty({ type: Number, nullable: true })
  tankLiters!: number | null;

  @ApiProperty({ type: String, nullable: true, format: 'date' })
  insuranceValidUntil!: string | null;

  @ApiProperty({ type: () => LoanerPickerlDto, nullable: true })
  pickerl!: LoanerPickerlDto | null;

  @ApiProperty()
  active!: boolean;

  @ApiProperty()
  prepareAfterReturn!: boolean;

  @ApiPropertyOptional({
    description:
      'Open workshop order that keeps the car right now (fleet list).',
  })
  openOrderNumber?: string;

  @ApiPropertyOptional({
    type: () => [LoanerOpenOrderPeriodDto],
    description: 'Times open workshop orders keep the car (fleet list).',
  })
  openOrderPeriods?: LoanerOpenOrderPeriodDto[];

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class LoanerAvailabilityItemDto {
  @ApiProperty({ type: () => LoanerVehicleResponseDto })
  vehicle!: LoanerVehicleResponseDto;

  @ApiProperty()
  available!: boolean;

  @ApiPropertyOptional({
    description: 'Open workshop order that keeps the car in the period.',
  })
  openOrderNumber?: string;
}

export class LoanerAvailabilityResponseDto {
  @ApiProperty({ type: [LoanerAvailabilityItemDto] })
  data!: LoanerAvailabilityItemDto[];

  @ApiProperty()
  from!: string;

  @ApiProperty()
  to!: string;

  @ApiPropertyOptional()
  asOf?: string;
}
