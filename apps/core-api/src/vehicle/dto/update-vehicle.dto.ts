import {
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  TrimText,
  TrimTextToNull,
} from '../../common/validation/trimmed-text.js';
import { VehicleRegulatoryFieldsDto } from './vehicle-regulatory-fields.dto.js';

export class UpdateVehicleDto extends VehicleRegulatoryFieldsDto {
  @ApiProperty({ required: false })
  @TrimText()
  @IsString()
  @IsNotEmpty()
  @IsOptional()
  make?: string;

  @ApiProperty({ required: false })
  @TrimText()
  @IsString()
  @IsNotEmpty()
  @IsOptional()
  model?: string;

  @ApiProperty({ required: false })
  @IsInt()
  @Min(1900)
  @Max(2100)
  @IsOptional()
  year?: number;

  @ApiProperty({ type: String, required: false, nullable: true })
  @TrimTextToNull()
  @IsString()
  @IsOptional()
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
