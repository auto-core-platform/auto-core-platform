import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { VehicleNovaSource, VehicleNovaStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { IsCalendarDate } from '../../../common/validation/calendar-date.js';
import { MaxVehiclePrice } from '../../dto/vehicle-price-limit.js';

const trimToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

/** One new NoVA status for a car. Sent as multipart form data when a document is attached. */
export class RecordVehicleNovaStatusDto {
  @ApiProperty({ enum: VehicleNovaStatus })
  @IsEnum(VehicleNovaStatus)
  status!: VehicleNovaStatus;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @Transform(trimToUndefined)
  @IsOptional()
  @IsCalendarDate('VEHICLE_NOVA_DATE_INVALID')
  paid_on?: string;

  @ApiPropertyOptional()
  @Transform(trimToUndefined)
  @Type(() => Number)
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @MaxVehiclePrice()
  amount?: number;

  @ApiPropertyOptional({ enum: VehicleNovaSource })
  @Transform(trimToUndefined)
  @IsOptional()
  @IsEnum(VehicleNovaSource)
  source?: VehicleNovaSource;

  @ApiPropertyOptional({ maxLength: 500 })
  @Transform(trimToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class VehicleNovaEntryDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: VehicleNovaStatus }) status!: VehicleNovaStatus;
  @ApiProperty({ type: String, format: 'date', nullable: true })
  paid_on!: string | null;
  @ApiProperty({ type: String, nullable: true }) amount!: string | null;
  @ApiProperty({ enum: VehicleNovaSource, nullable: true })
  source!: VehicleNovaSource | null;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty({ type: String, nullable: true })
  document_filename!: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) created_at!: string;
  @ApiProperty({ type: String, nullable: true })
  created_by_name!: string | null;
}

export class VehicleNovaStatusDto {
  @ApiProperty({ enum: VehicleNovaStatus }) status!: VehicleNovaStatus;
  @ApiProperty({
    type: [VehicleNovaEntryDto],
    description: 'Newest first; the first entry is the current status.',
  })
  entries!: VehicleNovaEntryDto[];
}
