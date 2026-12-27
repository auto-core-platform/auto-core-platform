import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { VehicleSaleNovaSource } from '@prisma/client';
import {
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { MAX_LINE_AMOUNT } from '../lines/vehicle-sale-line.rules.js';

const isCalculator = (dto: SaveVehicleSaleNovaDto) =>
  dto.source === VehicleSaleNovaSource.CALCULATOR;

const isManual = (dto: SaveVehicleSaleNovaDto) =>
  dto.source === VehicleSaleNovaSource.MANUAL;

/** AUT-4555: writes the NoVA position, from the calculator or a typed amount. */
export class SaveVehicleSaleNovaDto {
  @ApiProperty({ enum: VehicleSaleNovaSource })
  @IsEnum(VehicleSaleNovaSource)
  source!: VehicleSaleNovaSource;

  @ApiPropertyOptional({ description: 'CALCULATOR: net tax base.' })
  @ValidateIf(isCalculator)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_LINE_AMOUNT)
  net_price?: number;

  @ApiPropertyOptional({ format: 'date', description: 'CALCULATOR: tax day.' })
  @ValidateIf(isCalculator)
  @IsDateString()
  tax_date?: string;

  @ApiPropertyOptional({
    format: 'date',
    description: 'CALCULATOR: day of the written contract (§ 6 Abs. 7 NoVAG).',
  })
  @IsOptional()
  @IsDateString()
  contract_date?: string;

  @ApiPropertyOptional({ description: 'MANUAL: the amount; 0 is allowed.' })
  @ValidateIf(isManual)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_LINE_AMOUNT)
  amount?: number;

  @ApiPropertyOptional({
    maxLength: 120,
    description: 'MANUAL: where the amount comes from.',
  })
  @ValidateIf(isManual)
  @IsString()
  @MaxLength(120)
  source_text?: string;

  @ApiPropertyOptional({
    maxLength: 200,
    description: 'Required when the car already counts as NoVA paid.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  paid_reason?: string;
}

export class VehicleSaleNovaPaidDto {
  @ApiProperty({ format: 'date', nullable: true, type: String })
  paid_on!: string | null;

  @ApiProperty({ nullable: true, type: String })
  amount!: string | null;
}

/** What the NoVA dialog starts with. */
export class VehicleSaleNovaProposalDto {
  @ApiProperty({ description: 'Net of car and accessories after discounts.' })
  net_price!: string;

  @ApiProperty({ format: 'date' })
  tax_date!: string;

  @ApiProperty({ nullable: true, type: Number })
  co2_g_km!: number | null;

  @ApiProperty({ format: 'date', nullable: true, type: String })
  contract_date!: string | null;

  @ApiProperty({ nullable: true, type: VehicleSaleNovaPaidDto })
  paid!: VehicleSaleNovaPaidDto | null;
}
