import { ApiProperty } from '@nestjs/swagger';
import { ListCursorPageMetaDto } from '../../common/dto/list-cursor-response.dto.js';
import { PaginationMetaDto } from '../../common/dto/paginated-response.dto.js';
import { PurchaseOrderStatus } from '@prisma/client';
import { CatalogItemResponseDto } from '../../inventory/dto/inventory-response.dto.js';
import { VendorResponseDto } from '../../vendor/dto/vendor-response.dto.js';

export class PurchaseOrderItemResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  catalog_item_id!: string;

  @ApiProperty({
    type: () => CatalogItemResponseDto,
    required: false,
  })
  catalog_item?: CatalogItemResponseDto;

  @ApiProperty()
  quantity!: number;

  @ApiProperty()
  quantity_received!: number;

  @ApiProperty({
    description: 'Over-delivery accepted into the order quantity',
  })
  quantity_over_accepted!: number;

  @ApiProperty({ description: 'Over-delivery returned to the vendor' })
  quantity_rejected!: number;

  @ApiProperty({ type: String, example: '12.50' })
  unit_cost!: string;
}

export class PurchaseOrderResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  vendor_id!: string;

  @ApiProperty({ type: () => VendorResponseDto })
  vendor!: VendorResponseDto;

  @ApiProperty({
    enum: PurchaseOrderStatus,
    enumName: 'PurchaseOrderStatus',
  })
  status!: PurchaseOrderStatus;

  @ApiProperty()
  order_number!: string;

  @ApiProperty({ type: [PurchaseOrderItemResponseDto] })
  items!: PurchaseOrderItemResponseDto[];

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Expected delivery day (UTC midnight of the calendar date)',
  })
  expected_delivery_date!: Date | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  sent_at!: Date | null;
}

export class PurchaseOrderPaginatedResponseDto {
  @ApiProperty({ type: [PurchaseOrderResponseDto] })
  data!: PurchaseOrderResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}

export class PurchaseOrderCursorPageResponseDto {
  @ApiProperty({ type: [PurchaseOrderResponseDto] })
  data!: PurchaseOrderResponseDto[];

  @ApiProperty({ type: ListCursorPageMetaDto })
  meta!: ListCursorPageMetaDto;
}

export class PurchaseReceiptLineResponseDto {
  @ApiProperty()
  purchase_order_item_id!: string;

  @ApiProperty()
  quantity!: number;
}

export class PurchaseReceiptUserResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

export class PurchaseReceiptResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, nullable: true })
  delivery_note_number!: string | null;

  @ApiProperty({ type: String, example: '2026-12-09' })
  received_on!: string;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: () => PurchaseReceiptUserResponseDto, nullable: true })
  received_by!: PurchaseReceiptUserResponseDto | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty({ type: [PurchaseReceiptLineResponseDto] })
  lines!: PurchaseReceiptLineResponseDto[];
}
