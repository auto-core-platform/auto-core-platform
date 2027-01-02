import {
  IsBoolean,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

/** Generous bounds: these are stored values handed back, so legacy rows must pass. */
const STORED_TEXT_MAX = 1000;
const STORED_INT_MAX = 2147483647;

const NotUndefined = () =>
  ValidateIf((_, value: unknown) => value !== undefined);

/**
 * AUT-3634: the values the editor saw for the fields it now changes. A field somebody else
 * changed in the meantime refuses the save (VEHICLE_FIELD_CONFLICT) instead of overwriting it.
 */
export class VehicleExpectedValuesDto {
  @ApiPropertyOptional({ type: String })
  @NotUndefined()
  @IsString()
  @MaxLength(STORED_TEXT_MAX)
  make?: string;

  @ApiPropertyOptional({ type: String })
  @NotUndefined()
  @IsString()
  @MaxLength(STORED_TEXT_MAX)
  model?: string;

  @ApiPropertyOptional({ type: Number })
  @NotUndefined()
  @IsInt()
  @Max(STORED_INT_MAX)
  year?: number;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(STORED_TEXT_MAX)
  engine_code?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(STORED_TEXT_MAX)
  vin?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(STORED_TEXT_MAX)
  plate?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(STORED_TEXT_MAX)
  hsn?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(STORED_TEXT_MAX)
  tsn?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsISO8601({ strict: true })
  @MaxLength(STORED_TEXT_MAX)
  first_registration_date?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  @Max(STORED_INT_MAX)
  co2_wltp_g_km?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  @Max(STORED_INT_MAX)
  co2_nedc_g_km?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(STORED_TEXT_MAX)
  typenschein_no?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(STORED_TEXT_MAX)
  nova_class?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(STORED_TEXT_MAX)
  emission_class?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(STORED_TEXT_MAX)
  vehicle_type?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(STORED_TEXT_MAX)
  fuel_type?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  @Max(STORED_INT_MAX)
  power_kw?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(STORED_TEXT_MAX)
  color?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(STORED_TEXT_MAX)
  national_code?: string | null;

  @ApiPropertyOptional({ type: Boolean })
  @NotUndefined()
  @IsBoolean()
  pickerl_annual?: boolean;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  customer_id?: string | null;

  /** AUT-4283: the custom field values the editor saw, by key, for the keys it now changes. */
  @ApiPropertyOptional({ type: Object, additionalProperties: true })
  @NotUndefined()
  @IsObject()
  custom_fields?: Record<string, unknown>;
}
