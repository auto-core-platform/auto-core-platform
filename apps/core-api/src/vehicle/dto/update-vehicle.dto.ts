import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { VehicleExpectedValuesDto } from './vehicle-expected-values.dto.js';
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

/** HSN and TSN (German key numbers) are a few characters long. */
const VEHICLE_KEY_NUMBER_MAX_LENGTH = 20;

export class UpdateVehicleDto extends VehicleMasterDataFieldsDto {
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

  @NullableVehicleText(VehicleMaxLength(VEHICLE_ENGINE_CODE_MAX_LENGTH))
  engine_code?: string | null;

  @NullableVehicleText()
  vin?: string | null;

  @NullableVehicleText(VehicleMaxLength(VEHICLE_KEY_NUMBER_MAX_LENGTH))
  hsn?: string | null;

  @NullableVehicleText(VehicleMaxLength(VEHICLE_KEY_NUMBER_MAX_LENGTH))
  tsn?: string | null;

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
    type: [String],
    format: 'uuid',
    description:
      'Payer, leasing and driver rows that stay when the car changes hands. All others end that day.',
  })
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID(undefined, { each: true })
  @IsOptional()
  keep_party_ids?: string[];

  @ApiPropertyOptional({ type: () => VehicleExpectedValuesDto })
  @ValidateNested()
  @Type(() => VehicleExpectedValuesDto)
  @IsOptional()
  expected_values?: VehicleExpectedValuesDto;

  @ApiPropertyOptional({
    type: Object,
    additionalProperties: true,
    description: 'Tenant-defined custom field values keyed by definition key.',
  })
  @IsObject()
  @IsOptional()
  custom_fields?: Record<string, unknown>;
}
