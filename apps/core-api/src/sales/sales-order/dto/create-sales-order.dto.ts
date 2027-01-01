import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  Max,
  Min,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DiscountType, PriceSource } from '@prisma/client';
import { CustomerBlockOverrideDto } from '../../../common/dto/customer-block-override.dto.js';

export const SALES_ORDER_ITEM_DESCRIPTION_REQUIRED =
  'SALES_ORDER_ITEM_DESCRIPTION_REQUIRED';
export const SALES_ORDER_ITEM_QUANTITY_INVALID =
  'SALES_ORDER_ITEM_QUANTITY_INVALID';
export const SALES_ORDER_ITEM_PRICE_NEGATIVE =
  'SALES_ORDER_ITEM_PRICE_NEGATIVE';

/** Keeps both values inside their database columns. */
const MAX_CORE_INPUT = 9_999_999;

const coded = (code: string) => ({ summary: code, code });

export class CreateSalesOrderItemDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsUUID()
  @IsOptional()
  catalog_item_id?: string;

  @ApiPropertyOptional({
    description:
      'Labor line: quantity is hours. Ignored for a line with a catalog_item_id.',
  })
  @IsBoolean()
  @IsOptional()
  is_labor?: boolean;

  @ApiProperty({ description: 'Line description; trimmed, must not be blank.' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty({
    message: 'description must not be blank',
    context: coded(SALES_ORDER_ITEM_DESCRIPTION_REQUIRED),
  })
  description!: string;

  @ApiProperty({ description: 'Quantity, must be greater than 0.' })
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive({
    message: 'quantity must be greater than 0',
    context: coded(SALES_ORDER_ITEM_QUANTITY_INVALID),
  })
  quantity!: number;

  @ApiProperty({ description: 'Unit price, must not be negative.' })
  @IsNumber()
  @Min(0, {
    message: 'unit_price must not be negative',
    context: coded(SALES_ORDER_ITEM_PRICE_NEGATIVE),
  })
  unit_price!: number;

  @ApiPropertyOptional()
  @IsNumber()
  @IsOptional()
  tax_rate?: number;

  @ApiPropertyOptional({
    enum: DiscountType,
    enumName: 'DiscountType',
    nullable: true,
    description:
      'Line discount type. Requires line_discount_value; null clears the discount.',
  })
  @IsEnum(DiscountType)
  @IsOptional()
  line_discount_type?: DiscountType | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description:
      'Line discount: percent (0-100) or flat amount up to the line value.',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsOptional()
  line_discount_value?: number | null;

  @ApiPropertyOptional({
    enum: PriceSource,
    enumName: 'PriceSource',
    description:
      'Where the sent price came from. Missing or MANUAL keeps it; anything else is priced by the server.',
  })
  @IsEnum(PriceSource)
  @IsOptional()
  price_source?: PriceSource | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description:
      'Starter battery, DE: number of old batteries returned. null = not answered; omitted keeps the stored answer.',
  })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MAX_CORE_INPUT)
  @IsOptional()
  returned_core_quantity?: number | null;

  @ApiPropertyOptional({
    description:
      'Exchange part: true when the old part was handed over at once, so no core charge is billed.',
  })
  @IsBoolean()
  @IsOptional()
  core_charge_removed?: boolean;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description:
      'Starter battery, AT: voluntary deposit per unit, net. null removes it.',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MAX_CORE_INPUT)
  @IsOptional()
  deposit_unit_net?: number | null;
}

export class CreateSalesOrderDto extends CustomerBlockOverrideDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  customer_id!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsUUID()
  @IsOptional()
  vehicle_id?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description:
      'Invoice recipient. Omitted: the stored one of the car or customer; null or the customer: the customer pays.',
  })
  @IsUUID()
  @IsOptional()
  billToCustomerId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: 100,
    description:
      "AUT-4910: the customer's order number. It can be changed until the invoice is issued.",
  })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  payerOrderNumber?: string | null;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  notes?: string;

  @ApiPropertyOptional({
    format: 'date',
    description:
      'Creates a quote (status QUOTE) that holds its prices through this day.',
  })
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsOptional()
  quote_valid_until?: string;

  @ApiProperty({ type: [CreateSalesOrderItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateSalesOrderItemDto)
  items!: CreateSalesOrderItemDto[];
}
