import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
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
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  VehicleArrivalOrigin,
  VehicleTransportClaimStatus,
} from '@prisma/client';
import {
  ARRIVAL_DAMAGE_MAX,
  ARRIVAL_PHOTO_MAX_CHARS,
  ARRIVAL_PHOTO_PATTERN,
  ARRIVAL_SIGNATURE_MAX_CHARS,
} from '../arrival.limits.js';

const trimmed = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class ArrivalDamageDto {
  @ApiProperty({ maxLength: 100 })
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  place!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(500)
  note?: string;

  @ApiPropertyOptional({ maxLength: ARRIVAL_PHOTO_MAX_CHARS })
  @IsOptional()
  @IsString()
  @MaxLength(ARRIVAL_PHOTO_MAX_CHARS)
  @Matches(ARRIVAL_PHOTO_PATTERN)
  photo_data_url?: string;
}

export class CreateArrivalCheckDto {
  @ApiProperty({ maxLength: 64 })
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  client_request_id!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  vehicle_id!: string;

  @ApiPropertyOptional({ enum: VehicleArrivalOrigin })
  @IsOptional()
  @IsEnum(VehicleArrivalOrigin)
  origin?: VehicleArrivalOrigin;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  carrier_vendor_id?: string;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(9_999_999)
  mileage?: number;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20)
  key_count?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  papers_present?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(200, { each: true })
  missing_items?: string[];

  @ApiPropertyOptional({ type: [ArrivalDamageDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(ARRIVAL_DAMAGE_MAX)
  @ValidateNested({ each: true })
  @Type(() => ArrivalDamageDto)
  damages?: ArrivalDamageDto[];

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(120)
  driver_name?: string;

  @ApiPropertyOptional({ maxLength: ARRIVAL_SIGNATURE_MAX_CHARS })
  @IsOptional()
  @IsString()
  @MaxLength(ARRIVAL_SIGNATURE_MAX_CHARS)
  @Matches(ARRIVAL_PHOTO_PATTERN)
  signature_data_url?: string;
}

export class TransportClaimListQueryDto {
  @ApiPropertyOptional({ enum: VehicleTransportClaimStatus })
  @IsOptional()
  @IsEnum(VehicleTransportClaimStatus)
  status?: VehicleTransportClaimStatus;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  page?: number;
}

export class LinkArrivalRepairOrderDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  workshop_order_id!: string;
}

export class UpdateTransportClaimDto {
  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String })
  @IsOptional()
  @IsUUID()
  vendor_id?: string | null;

  @ApiPropertyOptional({ format: 'date', nullable: true, type: String })
  @IsOptional()
  @IsDateString()
  reported_on?: string | null;

  @ApiPropertyOptional({ maxLength: 60, nullable: true, type: String })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(60)
  claim_number?: string | null;

  @ApiPropertyOptional({ nullable: true, type: Number })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9_999_999.99)
  expected_amount?: number | null;

  @ApiPropertyOptional({ format: 'date', nullable: true, type: String })
  @IsOptional()
  @IsDateString()
  follow_up_on?: string | null;

  @ApiPropertyOptional({
    description: 'Stored on the carrier for its later claims.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  carrier_follow_up_days?: number;

  @ApiPropertyOptional({ enum: VehicleTransportClaimStatus })
  @IsOptional()
  @IsEnum(VehicleTransportClaimStatus)
  status?: VehicleTransportClaimStatus;
}

export class RecordClaimRefundDto {
  @ApiProperty({ minimum: 0.01 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(9_999_999.99)
  amount!: number;

  @ApiProperty({ format: 'date' })
  @IsDateString()
  received_on!: string;
}
