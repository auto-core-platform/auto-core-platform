import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';

export const VEHICLE_MILEAGE_SOURCES = [
  'MANUAL',
  'ORDER',
  'LOANER',
  'VEHICLE',
] as const;
export type VehicleMileageSource = (typeof VEHICLE_MILEAGE_SOURCES)[number];

export class RecordVehicleMileageDto {
  @ApiProperty({ type: Number, minimum: 0, maximum: 9_999_999 })
  @IsInt()
  @Min(0)
  @Max(9_999_999)
  mileage!: number;

  @ApiPropertyOptional({
    description: 'Confirms a reading below the one on the vehicle.',
  })
  @IsBoolean()
  @IsOptional()
  confirmLower?: boolean;
}

export class VehicleMileageReadingDto {
  @ApiProperty({ type: Number })
  mileage!: number;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Null for a value with no dated source (import, master data).',
  })
  recordedAt!: string | null;

  @ApiProperty({ enum: VEHICLE_MILEAGE_SOURCES })
  source!: VehicleMileageSource;

  @ApiProperty({ type: String, nullable: true })
  orderNumber!: string | null;
}

export class VehicleMileageResponseDto {
  @ApiProperty({ type: () => VehicleMileageReadingDto, nullable: true })
  current!: VehicleMileageReadingDto | null;

  @ApiProperty({
    type: () => [VehicleMileageReadingDto],
    description: 'Dated readings, newest first (at most 50).',
  })
  history!: VehicleMileageReadingDto[];
}
