import {
  IsArray,
  ValidateNested,
  IsBoolean,
  IsString,
  IsNotEmpty,
  IsNumber,
  Min,
  Max,
  IsOptional,
  IsUUID,
  IsIn,
  ArrayMinSize,
  MaxLength,
  ArrayMaxSize,
  IsEnum,
  ValidateIf,
} from 'class-validator';
import { SupplierReturnReason } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';
import { MAX_PURCHASE_ORDER_UNIT_COST } from '../purchase-order-limits.js';
import { itemsRequiredContext } from './purchase-dto-limits.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const OVER_DELIVERY_DECISIONS = ['ACCEPT', 'REJECT'] as const;
export type OverDeliveryDecision = (typeof OVER_DELIVERY_DECISIONS)[number];

export class ReceiveItemDto {
  @ApiProperty({
    format: 'uuid',
    description: 'purchase_order_item.id',
  })
  @IsString()
  @IsNotEmpty()
  itemId!: string;

  @ApiProperty({
    example: 1.5,
    minimum: 0.001,
    multipleOf: 0.001,
    type: 'number',
  })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity!: number;

  @ApiPropertyOptional({
    description:
      'Net price of this delivery, if it differs from the order line. Earlier deliveries keep their price; a line without a price takes this one.',
    example: 12.5,
    minimum: 0,
    maximum: MAX_PURCHASE_ORDER_UNIT_COST,
    type: 'number',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_PURCHASE_ORDER_UNIT_COST)
  unitCost?: number;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Free-stock bin for unlinked or released items. Defaults to the general bin of the target warehouse.',
  })
  @IsString()
  @IsOptional()
  locationId?: string;

  @ApiPropertyOptional({
    enum: OVER_DELIVERY_DECISIONS,
    description:
      'Decision when quantity exceeds the open rest. ACCEPT raises the ordered quantity and books everything, also on a fully received line; a job-reserved line gets its ordered units and the excess goes to free stock. REJECT books only the open rest and notes the excess as returned to the vendor. Required (PURCHASE_RECEIPT_EXCEEDS_REMAINING) when the quantity exceeds the rest.',
  })
  @IsIn(OVER_DELIVERY_DECISIONS)
  @IsOptional()
  overDelivery?: OverDeliveryDecision;
}

export class ReceiptComplaintDto {
  @ApiProperty({ format: 'uuid', description: 'purchase_order_item.id' })
  @IsUUID()
  itemId!: string;

  @ApiProperty({ example: 1, minimum: 0.001, type: 'number' })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(9_999_999)
  quantity!: number;

  @ApiProperty({ enum: SupplierReturnReason })
  @IsEnum(SupplierReturnReason)
  reason!: SupplierReturnReason;

  @ApiPropertyOptional({
    description: 'The units stay open on the order for a redelivery.',
  })
  @IsBoolean()
  @IsOptional()
  keepOpen?: boolean;

  @ApiPropertyOptional({
    description:
      'Net price of this delivery, if it differs from the order line.',
    minimum: 0,
    maximum: MAX_PURCHASE_ORDER_UNIT_COST,
    type: 'number',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_PURCHASE_ORDER_UNIT_COST)
  unitCost?: number;
}

export class WrongPartDto {
  @ApiPropertyOptional({ maxLength: 100 })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  partNumber?: string;

  @ApiProperty({ maxLength: 300 })
  @IsString()
  @MaxLength(300)
  description!: string;

  @ApiProperty({ example: 1, minimum: 0.001, type: 'number' })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(9_999_999)
  quantity!: number;
}

export class ReceivePurchaseOrderDto {
  @ApiProperty({
    type: () => [ReceiveItemDto],
    description: 'May be empty when complaints or wrong parts are sent.',
  })
  @IsArray()
  @ValidateIf(
    (dto: ReceivePurchaseOrderDto) =>
      !dto.complaints?.length && !dto.wrongParts?.length,
  )
  @ArrayMinSize(1, itemsRequiredContext('PURCHASE_RECEIPT_ITEMS_REQUIRED'))
  @ValidateNested({ each: true })
  @Type(() => ReceiveItemDto)
  items!: ReceiveItemDto[];

  @ApiPropertyOptional({ type: () => [ReceiptComplaintDto] })
  @IsArray()
  @IsOptional()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ReceiptComplaintDto)
  complaints?: ReceiptComplaintDto[];

  @ApiPropertyOptional({ type: () => [WrongPartDto] })
  @IsArray()
  @IsOptional()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => WrongPartDto)
  wrongParts?: WrongPartDto[];

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Target warehouse of the receipt. Optional when the site has exactly one warehouse; required otherwise (RECEIPT_WAREHOUSE_REQUIRED).',
  })
  @IsUUID()
  @IsOptional()
  warehouseRootId?: string;
  @ApiPropertyOptional({
    maxLength: 100,
    description: 'Delivery note number of the paper delivery.',
  })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  deliveryNoteNumber?: string;

  @ApiPropertyOptional({
    description:
      'Book although this delivery note number is already booked for the supplier (DELIVERY_NOTE_ALREADY_BOOKED).',
  })
  @IsBoolean()
  @IsOptional()
  confirmDuplicateDeliveryNote?: boolean;

  @ApiPropertyOptional({
    example: '2026-12-09',
    description: 'Delivery date (YYYY-MM-DD); defaults to today.',
  })
  @IsCalendarDate('DATE_INVALID')
  @IsOptional()
  receivedOn?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  note?: string;
}
