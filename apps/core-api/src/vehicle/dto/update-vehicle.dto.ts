import {
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  TrimText,
  TrimTextToNull,
} from '../../common/validation/trimmed-text.js';
import {
  VEHICLE_MAKE_REQUIRED,
  VEHICLE_MODEL_REQUIRED,
  VehicleRequiredText,
} from './vehicle-required-text.js';
import {
  VEHICLE_ENGINE_CODE_MAX_LENGTH,
  VEHICLE_MAKE_MODEL_MAX_LENGTH,
  VehicleMaxLength,
  VehiclePlate,
} from './vehicle-text-limits.js';
import { VehicleRegulatoryFieldsDto } from './vehicle-regulatory-fields.dto.js';

export class UpdateVehicleDto extends VehicleRegulatoryFieldsDto {
  @ApiProperty({ required: false })
  @TrimText()
  @IsString()
  @VehicleRequiredText(VEHICLE_MAKE_REQUIRED)
  @VehicleMaxLength(VEHICLE_MAKE_MODEL_MAX_LENGTH)
  @IsOptional()
  make?: string;

  @ApiProperty({ required: false })
  @TrimText()
  @IsString()
  @VehicleRequiredText(VEHICLE_MODEL_REQUIRED)
  @VehicleMaxLength(VEHICLE_MAKE_MODEL_MAX_LENGTH)
  @IsOptional()
  model?: string;

  @ApiProperty({ required: false })
  @IsInt()
  @IsOptional()
  year?: number;

  @ApiProperty({ type: String, required: false, nullable: true })
  @TrimTextToNull()
  @IsString()
  @IsOptional()
  @VehicleMaxLength(VEHICLE_ENGINE_CODE_MAX_LENGTH)
  engine_code?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  @TrimTextToNull()
  @IsString()
  @IsOptional()
  vin?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  @TrimTextToNull()
  @IsString()
  @IsOptional()
  @VehiclePlate()
  plate?: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    required: false,
    nullable: true,
  })
  @IsUUID()
  @IsOptional()
  customer_id?: string | null;

  @ApiPropertyOptional({
    type: String,
    format: 'date',
    description:
      'Day (YYYY-MM-DD) the new owner starts when customer_id changes. Defaults to today; ' +
      'not before the current owner started and not in the future.',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsOptional()
  owner_valid_from?: string;

  @ApiPropertyOptional({
    type: Object,
    additionalProperties: true,
    description: 'Tenant-defined custom field values keyed by definition key.',
  })
  @IsObject()
  @IsOptional()
  custom_fields?: Record<string, unknown>;
}
