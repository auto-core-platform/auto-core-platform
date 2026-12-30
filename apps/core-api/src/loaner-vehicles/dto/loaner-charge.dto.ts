import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { LoanerChargeKind, LoanerChargeTaxType } from '@prisma/client';
import {
  LOANER_CHARGE_ATTACHMENT_PATTERN,
  LOANER_CHARGE_KINDS,
  LOANER_CHARGE_MAX_ATTACHMENT_CHARS,
  LOANER_CHARGE_MAX_PER_REQUEST,
} from '../loaner-charge.rules.js';
import { MAX_LOANER_FEE_CENTS, MaxLoanerFee } from '../loaner-limits.js';

export class LoanerChargeInputDto {
  @ApiProperty({ enum: LoanerChargeKind })
  @IsIn(LOANER_CHARGE_KINDS)
  kind!: LoanerChargeKind;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_LOANER_FEE_CENTS,
    description: 'Incl. VAT. Omit for FUEL to calculate it from the tank.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @MaxLoanerFee()
  amountCents?: number;

  @ApiPropertyOptional({
    description: 'Image or PDF data URL; required for FINE.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(LOANER_CHARGE_MAX_ATTACHMENT_CHARS)
  @Matches(LOANER_CHARGE_ATTACHMENT_PATTERN)
  attachmentDataUrl?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  attachmentName?: string;
}

export class LoanerChargeListInputDto {
  @ApiProperty({ type: [LoanerChargeInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(LOANER_CHARGE_MAX_PER_REQUEST)
  @ValidateNested({ each: true })
  @Type(() => LoanerChargeInputDto)
  charges!: LoanerChargeInputDto[];
}

export class LoanerChargeDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: LoanerChargeKind })
  kind!: LoanerChargeKind;

  @ApiProperty()
  description!: string;

  @ApiProperty({ description: 'Incl. VAT.' })
  amountCents!: number;

  @ApiProperty()
  taxRate!: number;

  @ApiProperty({ enum: ['ORDER', 'INVOICE', 'WAIVED', 'OPEN'] })
  state!: 'ORDER' | 'INVOICE' | 'WAIVED' | 'OPEN';

  @ApiPropertyOptional()
  attachmentDataUrl?: string;

  @ApiPropertyOptional()
  attachmentName?: string;
}

export class LoanerChargeListDto {
  @ApiProperty({ type: [LoanerChargeDto] })
  data!: LoanerChargeDto[];
}

export class LoanerChargeAddedDto {
  @ApiProperty()
  onOrder!: number;

  @ApiProperty()
  open!: number;
}

export class LoanerChargeTaxTypesDto {
  @ApiProperty({ enum: LoanerChargeTaxType })
  @IsIn(Object.values(LoanerChargeTaxType))
  FUEL!: LoanerChargeTaxType;

  @ApiProperty({ enum: LoanerChargeTaxType })
  @IsIn(Object.values(LoanerChargeTaxType))
  EXTRA_KM!: LoanerChargeTaxType;

  @ApiProperty({ enum: LoanerChargeTaxType })
  @IsIn(Object.values(LoanerChargeTaxType))
  CLEANING!: LoanerChargeTaxType;

  @ApiProperty({ enum: LoanerChargeTaxType })
  @IsIn(Object.values(LoanerChargeTaxType))
  TOLL!: LoanerChargeTaxType;

  @ApiProperty({ enum: LoanerChargeTaxType })
  @IsIn(Object.values(LoanerChargeTaxType))
  FINE!: LoanerChargeTaxType;

  @ApiProperty({ enum: LoanerChargeTaxType })
  @IsIn(Object.values(LoanerChargeTaxType))
  FINE_HANDLING!: LoanerChargeTaxType;

  @ApiProperty({ enum: LoanerChargeTaxType })
  @IsIn(Object.values(LoanerChargeTaxType))
  DAMAGE!: LoanerChargeTaxType;
}

export class LoanerChargeSettingsDto {
  @ApiProperty({ type: Number, nullable: true, description: 'Incl. VAT.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10_000)
  fuelPriceCentsPerLiter!: number | null;

  @ApiProperty({ type: Number, nullable: true, description: 'Incl. VAT.' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  fuelFlatFeeCents!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  nonTaxableRevenueGroupId!: number | null;

  @ApiProperty({ type: () => LoanerChargeTaxTypesDto })
  @IsObject()
  @ValidateNested()
  @Type(() => LoanerChargeTaxTypesDto)
  taxTypes!: LoanerChargeTaxTypesDto;
}
