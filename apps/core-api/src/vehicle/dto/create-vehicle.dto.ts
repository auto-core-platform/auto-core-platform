import { IsInt, IsObject, IsOptional, IsString, IsUUID } from 'class-validator';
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

export class CreateVehicleDto extends VehicleRegulatoryFieldsDto {
  @ApiProperty()
  @TrimText()
  @IsString()
  @VehicleRequiredText(VEHICLE_MAKE_REQUIRED)
  @VehicleMaxLength(VEHICLE_MAKE_MODEL_MAX_LENGTH)
  make!: string;

  @ApiProperty()
  @TrimText()
  @IsString()
  @VehicleRequiredText(VEHICLE_MODEL_REQUIRED)
  @VehicleMaxLength(VEHICLE_MAKE_MODEL_MAX_LENGTH)
  model!: string;

  @ApiProperty()
  @IsInt()
  year!: number;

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
    type: Object,
    additionalProperties: true,
    description: 'Tenant-defined custom field values keyed by definition key.',
  })
  @IsObject()
  @IsOptional()
  custom_fields?: Record<string, unknown>;
}
