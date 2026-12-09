import {
  IsArray,
  ValidateNested,
  IsString,
  IsNotEmpty,
  IsNumber,
  Min,
  IsOptional,
  IsUUID,
  IsIn,
  IsISO8601,
  Matches,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';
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
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity!: number;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Free-stock bin for unlinked or released items. Required when a linked reservation slice was released.',
  })
  @IsString()
  @IsOptional()
  locationId?: string;

  @ApiPropertyOptional({
    enum: OVER_DELIVERY_DECISIONS,
    description:
      'Decision when quantity exceeds the open rest. ACCEPT raises the ordered quantity and books everything; REJECT books only the rest and notes the excess as returned to the vendor. Required (PURCHASE_RECEIPT_EXCEEDS_REMAINING) when the quantity exceeds the rest.',
  })
  @IsIn(OVER_DELIVERY_DECISIONS)
  @IsOptional()
  overDelivery?: OverDeliveryDecision;
}

export class ReceivePurchaseOrderDto {
  @ApiProperty({ type: () => [ReceiveItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReceiveItemDto)
  items!: ReceiveItemDto[];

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
    example: '2026-12-09',
    description: 'Delivery date (YYYY-MM-DD); defaults to today.',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true, strictSeparator: true })
  @IsOptional()
  receivedOn?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  note?: string;
}
