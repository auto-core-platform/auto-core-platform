import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';
import { ReceiveItemDto } from '../dto/receive-items.dto.js';
import { itemsRequiredContext } from '../dto/purchase-dto-limits.js';
import { PurchaseOrderResponseDto } from '../dto/purchase-order-response.dto.js';

/** Orders one delivery can span; far above what a carton holds. */
export const MAX_DELIVERY_ORDERS = 100;

export class DeliveryOrderDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  orderId!: string;

  @ApiProperty({ type: () => [ReceiveItemDto] })
  @IsArray()
  @ArrayMinSize(1, itemsRequiredContext('PURCHASE_RECEIPT_ITEMS_REQUIRED'))
  @ValidateNested({ each: true })
  @Type(() => ReceiveItemDto)
  items!: ReceiveItemDto[];
}

export class ReceiveDeliveryDto {
  @ApiProperty({ format: 'uuid', description: 'Supplier of every order.' })
  @IsUUID()
  vendorId!: string;

  @ApiProperty({ type: () => [DeliveryOrderDto] })
  @IsArray()
  @ArrayMinSize(1, itemsRequiredContext('PURCHASE_RECEIPT_ITEMS_REQUIRED'))
  @ArrayMaxSize(MAX_DELIVERY_ORDERS)
  @ArrayUnique((order: DeliveryOrderDto) => order.orderId)
  @ValidateNested({ each: true })
  @Type(() => DeliveryOrderDto)
  orders!: DeliveryOrderDto[];

  @ApiPropertyOptional({ format: 'uuid' })
  @IsUUID()
  @IsOptional()
  warehouseRootId?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  deliveryNoteNumber?: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  confirmDuplicateDeliveryNote?: boolean;

  @ApiPropertyOptional({ example: '2026-12-09' })
  @IsCalendarDate('DATE_INVALID')
  @IsOptional()
  receivedOn?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  note?: string;
}

export class DeliveryVendorDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  openOrders!: number;
}

export class DeliveryWarehouseDto {
  @ApiProperty()
  warehouseId!: string;

  @ApiProperty({
    description: 'Bin that takes articles without a default bin.',
  })
  generalBinCode!: string;
}

export class DeliveryBinDto {
  @ApiProperty()
  catalogItemId!: string;

  @ApiProperty()
  warehouseId!: string;

  @ApiProperty()
  locationId!: string;

  @ApiProperty()
  code!: string;
}

export class DeliveryTargetsDto {
  @ApiProperty({ type: () => [DeliveryWarehouseDto] })
  warehouses!: DeliveryWarehouseDto[];

  @ApiProperty({ type: () => [DeliveryBinDto] })
  bins!: DeliveryBinDto[];
}

export class OpenDeliveryDto {
  @ApiProperty({ type: () => [PurchaseOrderResponseDto] })
  orders!: PurchaseOrderResponseDto[];

  @ApiProperty({ type: () => DeliveryTargetsDto })
  targets!: DeliveryTargetsDto;
}

export class ReceivedDeliveryOrderDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  order_number!: string;
}

export class ReceivedDeliveryDto {
  @ApiProperty({ type: () => [ReceivedDeliveryOrderDto] })
  orders!: ReceivedDeliveryOrderDto[];
}
