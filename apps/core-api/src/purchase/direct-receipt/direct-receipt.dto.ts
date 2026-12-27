import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Max,
  Min,
  ValidateNested,
  IsBoolean,
} from 'class-validator';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';
import {
  MAX_PURCHASE_ORDER_QTY,
  MAX_PURCHASE_ORDER_UNIT_COST,
} from '../purchase-order-limits.js';
import { itemsRequiredContext } from '../dto/purchase-dto-limits.js';

export const MAX_DIRECT_RECEIPT_LINES = 100;

export class DirectReceiptLineDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  catalogItemId!: string;

  @ApiProperty({ minimum: 0.001, multipleOf: 0.001, type: 'number' })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(MAX_PURCHASE_ORDER_QTY)
  quantity!: number;

  @ApiPropertyOptional({
    minimum: 0,
    type: 'number',
    description:
      'Net unit cost. Omit when unknown: the cost is estimated until the supplier bill sets it.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(MAX_PURCHASE_ORDER_UNIT_COST)
  unitCost?: number;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Open order line of this supplier that the part belongs to. It is received there; a quantity above its open rest goes on the new order.',
  })
  @IsOptional()
  @IsUUID()
  purchaseOrderItemId?: string;
}

export class CreateDirectReceiptDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  vendorId!: string;

  @ApiProperty({ maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(100)
  deliveryNoteNumber!: string;

  @ApiPropertyOptional({ example: '2026-12-09' })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  receivedOn?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Workshop order the new parts are reserved for.',
  })
  @IsOptional()
  @IsUUID()
  workshopOrderId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  warehouseRootId?: string;

  @ApiProperty({ type: () => [DirectReceiptLineDto] })
  @IsArray()
  @ArrayMinSize(1, itemsRequiredContext('PURCHASE_RECEIPT_ITEMS_REQUIRED'))
  @ArrayMaxSize(MAX_DIRECT_RECEIPT_LINES)
  @ArrayUnique((line: DirectReceiptLineDto) => line.catalogItemId)
  @ValidateNested({ each: true })
  @Type(() => DirectReceiptLineDto)
  lines!: DirectReceiptLineDto[];

  @ApiPropertyOptional({
    description:
      'The user confirmed ordering parts of a brand the supplier is not assigned (VENDOR_BRAND_NOT_SUPPORTED).',
  })
  @IsOptional()
  @IsBoolean()
  confirmOtherBrands?: boolean;
}

export class CheckDirectReceiptDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  vendorId!: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  deliveryNoteNumber?: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(MAX_DIRECT_RECEIPT_LINES)
  @IsUUID(undefined, { each: true })
  catalogItemIds!: string[];
}

export class DirectReceiptDuplicateDto {
  @ApiProperty()
  purchaseOrderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ example: '2026-12-09' })
  receivedOn!: string;
}

export class DirectReceiptOpenLineDto {
  @ApiProperty()
  catalogItemId!: string;

  @ApiProperty()
  purchaseOrderItemId!: string;

  @ApiProperty()
  purchaseOrderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty()
  openQuantity!: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Workshop order the open line is already reserved for.',
  })
  jobOrderNumber!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Customer (sales) order the open line was ordered for. Its goods are set aside for that order, not for a job.',
  })
  salesOrderNumber!: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Net unit cost of the order line. It applies when set; a typed cost only fills a line without one.',
  })
  unitCost!: number | null;
}

export class CheckDirectReceiptResponseDto {
  @ApiProperty({ type: () => DirectReceiptDuplicateDto, nullable: true })
  duplicate!: DirectReceiptDuplicateDto | null;

  @ApiProperty({ type: () => [DirectReceiptOpenLineDto] })
  openLines!: DirectReceiptOpenLineDto[];
}

export class DirectReceiptOrderDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  orderNumber!: string;
}

export class DirectReceiptResponseDto {
  @ApiProperty({
    type: () => [DirectReceiptOrderDto],
    description: 'Orders that received goods; the new one (if any) is first.',
  })
  orders!: DirectReceiptOrderDto[];
}
