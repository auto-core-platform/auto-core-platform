import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNumber, IsOptional, Min, ValidateIf } from 'class-validator';
import { MaxLineItemPrice } from './line-item-limits.js';

export const MANUAL_CORE_LINE_KINDS = [
  'CORE_CHARGE',
  'BATTERY_DEPOSIT',
  'CORE_VALUE_AT',
] as const;
export type ManualCoreLineKind = (typeof MANUAL_CORE_LINE_KINDS)[number];

export class AddWorkshopCoreLineDto {
  @ApiProperty({ enum: MANUAL_CORE_LINE_KINDS })
  @IsIn(MANUAL_CORE_LINE_KINDS)
  kind!: ManualCoreLineKind;

  @ApiPropertyOptional({
    description:
      'Net amount per unit. Never prefilled for CORE_VALUE_AT; optional where a default exists.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @MaxLineItemPrice()
  amountNet?: number;
}

export class SetWorkshopCoreValueDto {
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'DE: actual net core value of the line; null goes back to 10 % of the net list price.',
  })
  @ValidateIf((_, value) => value !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @MaxLineItemPrice()
  coreValueNet!: number | null;
}

export class WorkshopCoreLineResponseDto {
  @ApiProperty()
  id!: string;
}
