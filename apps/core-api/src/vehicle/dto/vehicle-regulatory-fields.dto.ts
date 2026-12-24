import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, ValidateIf } from 'class-validator';
import { VEHICLE_NOVA_CLASS_VALUES } from '../vehicle-regulatory.validation.js';

export class VehicleRegulatoryFieldsDto {
  @ApiPropertyOptional({
    type: String,
    format: 'date',
    nullable: true,
    description: 'Date of first registration (Erstzulassung)',
  })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  first_registration_date?: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: 600,
    description: 'CO₂ emissions WLTP (g/km)',
  })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  co2_wltp_g_km?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: 600,
    description: 'CO₂ emissions NEDC (g/km), optional legacy value',
  })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  co2_nedc_g_km?: number | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Type approval certificate number (Typenschein)',
  })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsString()
  typenschein_no?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    enum: [...VEHICLE_NOVA_CLASS_VALUES],
    description: 'NoVA classification (values may expand in future releases)',
  })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsString()
  nova_class?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Emission class (e.g. Euro 6d)',
  })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsString()
  emission_class?: string | null;
}

/** Fields of the vehicle create and update requests; the stock patch takes the regulatory ones only. */
export class VehicleMasterDataFieldsDto extends VehicleRegulatoryFieldsDto {
  @ApiPropertyOptional({
    type: Boolean,
    description:
      'Pickerl due every year (taxi, ambulance, class N, bus, trailer over 3.5 t).',
  })
  @IsBoolean()
  @ValidateIf((_, value: unknown) => value !== undefined)
  pickerl_annual?: boolean;
}
