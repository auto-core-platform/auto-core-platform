import { IsInt, IsObject, IsOptional, IsString, IsUUID } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TrimText } from '../../common/validation/trimmed-text.js';
import {
  VEHICLE_MAKE_REQUIRED,
  VEHICLE_MODEL_REQUIRED,
  VehicleRequiredText,
} from './vehicle-required-text.js';
import {
  VEHICLE_ENGINE_CODE_MAX_LENGTH,
  VEHICLE_MAKE_MODEL_MAX_LENGTH,
  NullableVehicleText,
  VehicleMaxLength,
  VehiclePlate,
} from './vehicle-text-limits.js';
import { VehicleMasterDataFieldsDto } from './vehicle-regulatory-fields.dto.js';

export class CreateVehicleDto extends VehicleMasterDataFieldsDto {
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

  @ApiPropertyOptional({
    description: 'Omitted when unknown (e.g. booked on the phone).',
  })
  @IsOptional()
  @IsInt()
  year?: number;

  @NullableVehicleText(VehicleMaxLength(VEHICLE_ENGINE_CODE_MAX_LENGTH))
  engine_code?: string | null;

  @NullableVehicleText()
  vin?: string | null;

  @NullableVehicleText(VehiclePlate())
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
