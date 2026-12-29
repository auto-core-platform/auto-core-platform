import {
  CostBearer,
  LaborStandardTimeSource,
  PriceSource,
  WorkshopLineItemType,
} from '@prisma/client';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  MAX_LINE_ITEM_AMOUNT,
  MAX_LINE_ITEM_QUANTITY,
  MaxLineItemHours,
  MaxLineItemPrice,
  MaxLineItemQuantity,
} from './line-item-limits.js';
import { IsLinePrice } from './line-item-price-sign.js';

export class ReplaceWorkshopTaskLineItemDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Existing line id for in-place update; omit to insert.',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Caller key of a new line: it becomes the line id, so sending the line again updates it instead of adding another.',
  })
  @IsOptional()
  @IsUUID()
  clientKey?: string;

  @ApiProperty({ enum: WorkshopLineItemType })
  @IsEnum(WorkshopLineItemType)
  type!: WorkshopLineItemType;

  @ApiProperty({
    description:
      'Empty only for an existing line stored without a number (open part request).',
  })
  @ValidateIf((line: { id?: string; itemNo?: unknown }) =>
    Boolean(!line.id || line.itemNo !== ''),
  )
  @IsString()
  @IsNotEmpty()
  itemNo!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  description!: string;

  @ApiProperty({
    example: 1.5,
    minimum: 0,
    maximum: MAX_LINE_ITEM_QUANTITY,
    multipleOf: 0.001,
    type: 'number',
    description:
      'At least 0.001; 0 is accepted only for an already cancelled line, which is ignored.',
  })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @MaxLineItemQuantity()
  @Type(() => Number)
  qty!: number;

  @ApiProperty({
    minimum: -MAX_LINE_ITEM_AMOUNT,
    maximum: MAX_LINE_ITEM_AMOUNT,
    description: 'Negative only on a free-text FEE line (deduction).',
  })
  @IsNumber()
  @IsLinePrice()
  @MaxLineItemPrice()
  @Type(() => Number)
  unitPrice!: number;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: -MAX_LINE_ITEM_AMOUNT,
    maximum: MAX_LINE_ITEM_AMOUNT,
    multipleOf: 0.01,
    description:
      'Gross unit price including VAT. Overrides unitPrice. Send null to switch to net pricing.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsLinePrice()
  @MaxLineItemPrice()
  grossUnitPrice?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: 100,
    description:
      'Line discount in percent; 0 or null removes it, omit to keep it.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  lineDiscountPercent?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    description:
      'Line discount as a net EUR amount, at most the line amount; 0 or null removes it, omit to keep it.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @MaxLineItemPrice()
  lineDiscountAmount?: number | null;

  @ApiPropertyOptional({
    enum: PriceSource,
    enumName: 'PriceSource',
    description:
      'Where the price of a new part line came from. Missing or MANUAL keeps it; anything else is priced by the server.',
  })
  @IsOptional()
  @IsEnum(PriceSource)
  priceSource?: PriceSource;

  @ApiPropertyOptional({
    type: Number,
    description:
      'VAT rate of the line in percent; only rates of the site country. Omit to keep it (new lines: prefilled).',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  taxRate?: number;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 300,
    description: 'Reason for 0 % VAT, printed on the invoice.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  taxReason?: string | null;

  @ApiPropertyOptional({
    maxLength: 300,
    description: 'Why a deduction line is given; required for a new one.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  deductionReason?: string;

  @ApiPropertyOptional({
    type: 'integer',
    description:
      'Revenue group (account) of a deduction line; required for a new one.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  revenueGroupId?: number;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  laborOperationId?: string;

  @ApiPropertyOptional({
    description:
      'LABOR line at a fixed price: unitPrice is the fixed price and standardAw the hours of one unit. Omit to keep it.',
  })
  @IsOptional()
  @IsBoolean()
  isFixedPrice?: boolean;

  @ApiPropertyOptional({
    description:
      'New LABOR or PART line given away on purpose; only with a price of 0. Saved lines use the free-of-charge route.',
  })
  @IsOptional()
  @IsBoolean()
  isFreeOfCharge?: boolean;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Stock item of a new PART line (from the line search). Omit for a free-text part.',
  })
  @IsOptional()
  @IsUUID()
  catalogItemId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Standard fee of a new FEE line picked from the line search.',
  })
  @IsOptional()
  @IsUUID()
  standardFeeId?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: MAX_LINE_ITEM_AMOUNT })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @MaxLineItemHours()
  @Type(() => Number)
  standardAw?: number;

  @ApiPropertyOptional({
    enum: LaborStandardTimeSource,
    description:
      'Where the time of a new LABOR line comes from; kept unchanged on existing lines.',
  })
  @IsOptional()
  @IsEnum(LaborStandardTimeSource)
  standardTimeSource?: LaborStandardTimeSource;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'With source CHOSEN: the chosen fitment; omit for the general time.',
  })
  @IsOptional()
  @IsUUID()
  standardTimeFitmentId?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: MAX_LINE_ITEM_AMOUNT })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @MaxLineItemHours()
  @Type(() => Number)
  actualHours?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: MAX_LINE_ITEM_AMOUNT })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @MaxLineItemPrice()
  @Type(() => Number)
  internalCostRate?: number;

  @ApiPropertyOptional({
    enum: CostBearer,
    nullable: true,
    description:
      'Cost bearer of this line (AUT-640). Null/omitted = the task cost bearer.',
  })
  @IsOptional()
  @IsEnum(CostBearer)
  costBearer?: CostBearer | null;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 100,
    nullable: true,
    description: 'Share in percent the customer pays of a GOODWILL line.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  @Type(() => Number)
  customerSharePct?: number | null;
}

export class ReplaceWorkshopTaskLineItemsDto {
  @ApiProperty({
    minimum: 0,
    type: 'integer',
    description: 'Version read before applying the patch.',
  })
  @IsInt()
  @Min(0)
  expectedLineItemsVersion!: number;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Return bin used when omitting a line with staged reservation quantity.',
  })
  @IsOptional()
  @IsUUID()
  returnLocationId?: string;

  @ApiProperty({
    type: () => [ReplaceWorkshopTaskLineItemDto],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReplaceWorkshopTaskLineItemDto)
  items!: ReplaceWorkshopTaskLineItemDto[];
}
