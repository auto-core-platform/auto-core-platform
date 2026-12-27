import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { VehicleSaleLineTaxRule, VehicleSaleLineType } from '@prisma/client';
import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { MAX_LINE_AMOUNT } from '../lines/vehicle-sale-line.rules.js';

/** The car's own line exists once per sale; only its price can change. */
export const ADDABLE_LINE_TYPES = [
  VehicleSaleLineType.ACCESSORY,
  VehicleSaleLineType.FITTING,
  VehicleSaleLineType.TRANSFER,
  VehicleSaleLineType.OTHER,
  VehicleSaleLineType.DISCOUNT,
  VehicleSaleLineType.REGISTRATION_FEE,
] as const;

/** NoVA has its own route (AUT-4555); a position here can never take its rule. */
const LINE_TAX_RULES = [
  VehicleSaleLineTaxRule.STANDARD,
  VehicleSaleLineTaxRule.PASS_THROUGH,
] as const;

/** AUT-4550: the VAT rule of a registration fee or other position. */
export class VehicleSaleLineTaxDto {
  @ApiPropertyOptional({
    enum: LINE_TAX_RULES,
    description:
      'PASS_THROUGH: money paid in the name of the customer, only for registration fee and other.',
  })
  @IsOptional()
  @IsIn(LINE_TAX_RULES)
  tax_rule?: (typeof LINE_TAX_RULES)[number];

  @ApiPropertyOptional({
    maxLength: 60,
    description: 'PASS_THROUGH only: receipt number of the authority.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  pass_through_reference?: string;

  @ApiPropertyOptional({
    description:
      'PASS_THROUGH only: the user confirms the amount is collected in the name of the customer.',
  })
  @IsOptional()
  @IsBoolean()
  pass_through_confirmed?: boolean;
}

export class CreateVehicleSaleLineDto extends VehicleSaleLineTaxDto {
  @ApiProperty({ enum: ADDABLE_LINE_TYPES })
  @IsIn(ADDABLE_LINE_TYPES)
  line_type!: (typeof ADDABLE_LINE_TYPES)[number];

  @ApiProperty({ maxLength: 200 })
  @IsString()
  @MaxLength(200)
  description!: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(99_999)
  quantity?: number;

  @ApiProperty({
    description:
      'Gross unit price. A discount is entered as a positive amount.',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MAX_LINE_AMOUNT)
  unit_price_gross!: number;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Accessory only: the article of the parts store.',
  })
  @IsOptional()
  @IsUUID()
  catalog_item_id?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Discount only. Omitted: the vehicle line.',
  })
  @IsOptional()
  @IsUUID()
  discount_target_line_id?: string;
}

export class PatchVehicleSaleLineDto extends VehicleSaleLineTaxDto {
  @ApiPropertyOptional({ maxLength: 200 })
  // Not `IsOptional`: that also lets `null` through, which is no description.
  @ValidateIf((_dto, value) => value !== undefined)
  @IsString()
  @MaxLength(200)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(99_999)
  quantity?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MAX_LINE_AMOUNT)
  unit_price_gross?: number;
}
