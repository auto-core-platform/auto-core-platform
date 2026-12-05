import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidateBy,
  ValidateNested,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from 'class-validator';
import {
  TyreConstruction,
  TyreMeasurementSource,
  TyreSeason,
  TyreVehicleWeightClass,
  TyreWeightClassSource,
  TyreWheelPosition,
  TyreWinterMarking,
  WorkshopMediaPurpose,
} from '@prisma/client';
import { PaginationMetaDto } from '../common/dto/paginated-response.dto.js';
import type {
  TyreEvaluation,
  TyreReasonCode,
  TyreStatus,
} from './tyre-evaluation.js';

function IsHundredthPrecision() {
  return ValidateBy({
    name: 'isHundredthPrecision',
    validator: {
      validate: (value: unknown) =>
        typeof value === 'number' &&
        Number.isFinite(value) &&
        value === Math.round(value * 100) / 100,
    },
  });
}

/** Inner and outer are optional, but only together: middle alone, or all three points. */
@ValidatorConstraint({ name: 'tyreTreadPointPair', async: false })
class TyreTreadPointPairConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, args?: ValidationArguments): boolean {
    const wheel = args?.object as CreateTyreWheelDto;
    return (wheel.treadInnerMm != null) === (wheel.treadOuterMm != null);
  }

  defaultMessage(): string {
    return 'treadInnerMm and treadOuterMm must both be set or both be omitted';
  }
}

export class CreateTyreWheelDto {
  @ApiProperty({ enum: TyreWheelPosition })
  @IsEnum(TyreWheelPosition)
  position!: TyreWheelPosition;

  @ApiPropertyOptional({ minimum: 0, maximum: 20, multipleOf: 0.01 })
  @IsOptional()
  @IsNumber()
  @IsHundredthPrecision()
  @Min(0)
  @Max(20)
  treadInnerMm?: number;

  @ApiProperty({ minimum: 0, maximum: 20, multipleOf: 0.01 })
  @IsNumber()
  @IsHundredthPrecision()
  @Min(0)
  @Max(20)
  @Validate(TyreTreadPointPairConstraint)
  treadMiddleMm!: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 20, multipleOf: 0.01 })
  @IsOptional()
  @IsNumber()
  @IsHundredthPrecision()
  @Min(0)
  @Max(20)
  treadOuterMm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  unevenWear?: boolean;

  @ApiProperty({ enum: TyreSeason })
  @IsEnum(TyreSeason)
  season!: TyreSeason;

  @ApiPropertyOptional({ enum: TyreConstruction, default: 'RADIAL' })
  @IsOptional()
  @IsEnum(TyreConstruction)
  construction?: TyreConstruction;

  @ApiPropertyOptional({ enum: TyreWinterMarking, default: 'NONE' })
  @IsOptional()
  @IsEnum(TyreWinterMarking)
  winterMarking?: TyreWinterMarking;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  brand?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  model?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 80 })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  size?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 80 })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  dot?: string | null;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  mediaId?: string | null;

  @ApiPropertyOptional({
    type: [String],
    maxItems: 10,
    description: 'Free-text damage notes for this wheel.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  damages?: string[];
}

export class CreateTyreMeasurementDto {
  @ApiProperty({ type: [CreateTyreWheelDto], minItems: 1, maxItems: 5 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @ArrayUnique((wheel: CreateTyreWheelDto) => wheel.position)
  @ValidateNested({ each: true })
  @Type(() => CreateTyreWheelDto)
  wheels!: CreateTyreWheelDto[];

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Capture time, defaults to now; cannot be in the future.',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  measuredAt?: string;

  @ApiPropertyOptional({
    enum: TyreVehicleWeightClass,
    default: 'UP_TO_3500_KG',
  })
  @IsOptional()
  @IsEnum(TyreVehicleWeightClass)
  weightClass?: TyreVehicleWeightClass;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Optional set belonging to this vehicle and active site.',
  })
  @IsOptional()
  @IsUUID()
  tyreSetId?: string;
}

export class TyreMeasurementQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}

class TyreDotResponseDto {
  @ApiProperty({ enum: ['MODERN', 'LEGACY_PRE_2000'] })
  format!: 'MODERN' | 'LEGACY_PRE_2000';
  @ApiProperty()
  productionWeek!: number;
  @ApiProperty({ type: Number, nullable: true })
  productionYear!: number | null;
  @ApiProperty({ type: String, format: 'date', nullable: true })
  productionDate!: string | null;
  @ApiProperty({ type: Number, nullable: true })
  ageMonths!: number | null;
  @ApiProperty()
  minimumAgeMonths!: number;
}

class TyreThresholdsResponseDto {
  @ApiProperty()
  legalMinimumMm!: number;
  @ApiProperty()
  recommendedBelowMm!: number;
  @ApiProperty()
  ordinaryMinimumMm!: number;
}

class TyreAgeRecommendationsResponseDto {
  @ApiProperty()
  conditionCheckFromMonths!: number;
  @ApiProperty()
  replacementFromMonths!: number;
}

export class TyreEvaluationResponseDto implements TyreEvaluation {
  @ApiProperty({ enum: [1] })
  version!: 1;
  @ApiProperty({ enum: ['AT_DE_2026_10'] })
  rulesVersion!: 'AT_DE_2026_10';
  @ApiProperty()
  country!: string;
  @ApiProperty({ format: 'date-time' })
  evaluatedAt!: string;
  @ApiProperty({ enum: TyreVehicleWeightClass })
  weightClass!: TyreVehicleWeightClass;
  @ApiProperty({ enum: ['EVALUATED', 'UNSUPPORTED_COUNTRY'] })
  state!: 'EVALUATED' | 'UNSUPPORTED_COUNTRY';
  @ApiProperty({ enum: ['GOOD', 'RECOMMENDED', 'URGENT'], nullable: true })
  status!: TyreStatus | null;
  @ApiProperty({
    isArray: true,
    enum: [
      'TREAD_BELOW_LEGAL_MINIMUM',
      'AT_WINTER_TREAD_INSUFFICIENT',
      'TREAD_REPLACEMENT_RECOMMENDED',
      'DE_ALPINE_MISSING',
      'AT_WINTER_RULE_NOTICE',
      'DOT_CONDITION_CHECK_RECOMMENDED',
      'DOT_REPLACEMENT_RECOMMENDED',
      'DOT_LEGACY_OVER_20_YEARS',
      'UNSUPPORTED_COUNTRY',
    ],
  })
  reasonCodes!: TyreReasonCode[];
  @ApiProperty()
  minimumTreadMm!: number;
  @ApiPropertyOptional({ enum: [1, 3] })
  treadPointsMeasured?: number;
  @ApiPropertyOptional()
  unevenWear?: boolean;
  @ApiProperty({ type: TyreThresholdsResponseDto, nullable: true })
  thresholds!: TyreThresholdsResponseDto | null;
  @ApiPropertyOptional({ type: TyreAgeRecommendationsResponseDto })
  ageRecommendations?: TyreAgeRecommendationsResponseDto;
  @ApiProperty({ type: TyreDotResponseDto, nullable: true })
  dot!: TyreDotResponseDto | null;
}

export class TyreWheelResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty({ enum: TyreWheelPosition })
  position!: TyreWheelPosition;
  @ApiProperty({ type: Number, nullable: true, minimum: 0, maximum: 20 })
  treadInnerMm!: number | null;
  @ApiProperty({ minimum: 0, maximum: 20, multipleOf: 0.01 })
  treadMiddleMm!: number;
  @ApiProperty({ type: Number, nullable: true, minimum: 0, maximum: 20 })
  treadOuterMm!: number | null;
  @ApiProperty({ enum: TyreSeason })
  season!: TyreSeason;
  @ApiProperty({ enum: TyreConstruction })
  construction!: TyreConstruction;
  @ApiProperty({ enum: TyreWinterMarking })
  winterMarking!: TyreWinterMarking;
  @ApiProperty({ type: String, nullable: true })
  brand!: string | null;
  @ApiProperty({ type: String, nullable: true })
  model!: string | null;
  @ApiProperty({ type: String, nullable: true })
  size!: string | null;
  @ApiProperty({ type: String, nullable: true })
  dot!: string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  mediaId!: string | null;
  @ApiProperty({ type: [String] })
  damages!: string[];
  @ApiProperty({ type: TyreEvaluationResponseDto })
  evaluation!: TyreEvaluationResponseDto;
}

export class TyreMeasurementResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty({ format: 'uuid' })
  siteId!: string;
  @ApiProperty({ format: 'uuid' })
  vehicleId!: string;
  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  workshopOrderId!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  checkInId!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  tyreSetId!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  tyreSetEventId!: string | null;
  @ApiProperty({ format: 'date-time' })
  measuredAt!: string;
  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  measuredBy!: string | null;
  @ApiProperty()
  measuredByName!: string;
  @ApiProperty()
  country!: string;
  @ApiProperty({ enum: TyreVehicleWeightClass })
  weightClass!: TyreVehicleWeightClass;
  @ApiProperty({ enum: TyreWeightClassSource })
  weightClassSource!: TyreWeightClassSource;
  @ApiProperty({ enum: TyreMeasurementSource })
  source!: TyreMeasurementSource;
  @ApiProperty({ type: String, nullable: true })
  sourceRef!: string | null;
  @ApiProperty({ enum: ['GOOD', 'RECOMMENDED', 'URGENT'], nullable: true })
  worstStatus!: TyreStatus | null;
  @ApiProperty({ type: [TyreWheelResponseDto] })
  wheels!: TyreWheelResponseDto[];
  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

export class TyreMeasurementListResponseDto {
  @ApiProperty({ type: [TyreMeasurementResponseDto] })
  data!: TyreMeasurementResponseDto[];
  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}

export class OrderTyreMediaItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['GENERAL', 'CHECK_IN'] })
  purpose!: WorkshopMediaPurpose;

  @ApiProperty()
  mime_type!: string;

  @ApiProperty()
  size_bytes!: number;

  @ApiProperty({ type: String, nullable: true, required: false })
  preview_url?: string | null;

  @ApiProperty({ enum: ['PENDING', 'READY', 'FAILED'], required: false })
  processing_status?: 'PENDING' | 'READY' | 'FAILED';
}

export class OrderTyreMediaListDto {
  @ApiProperty({ type: [OrderTyreMediaItemDto] })
  data!: OrderTyreMediaItemDto[];
}

/** OpenAPI-only schema for multipart work-order tyre media upload. */
export class UploadOrderTyreMediaBodyDto {
  @ApiProperty({ type: 'string', format: 'binary' })
  file!: unknown;

  @ApiPropertyOptional({ format: 'uuid' })
  client_upload_id?: string;
}
