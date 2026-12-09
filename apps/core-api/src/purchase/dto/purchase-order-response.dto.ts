import { ApiProperty } from '@nestjs/swagger';
import { ListCursorPageMetaDto } from '../../common/dto/list-cursor-response.dto.js';
import { PaginationMetaDto } from '../../common/dto/paginated-response.dto.js';
import { PartsReservationStatus, PurchaseOrderStatus } from '@prisma/client';
import { CatalogItemResponseDto } from '../../inventory/dto/inventory-response.dto.js';
import { VendorResponseDto } from '../../vendor/dto/vendor-response.dto.js';

export class PurchaseOrderJobReservationDto {
  @ApiProperty({
    enum: PartsReservationStatus,
    enumName: 'PartsReservationStatus',
  })
  status!: PartsReservationStatus;

  @ApiProperty({ format: 'uuid' })
  workshopOrderId!: string;

  @ApiProperty()
  workshopOrderNumber!: string;

  @ApiProperty({ type: String, nullable: true })
  plate!: string | null;

  @ApiProperty({ type: Date, nullable: true })
  scheduledStartAt!: Date | null;

  @ApiProperty({
    type: String,
    nullable: true,
    format: 'uuid',
    description: 'Staging tote of the job; received goods are booked there.',
  })
  toteId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  toteCode!: string | null;
}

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

  @ApiProperty({
    type: () => PurchaseOrderJobReservationDto,
    nullable: true,
    required: false,
    description:
      'Workshop job this item is reserved for; null for plain stock orders.',
  })
  job_reservation?: PurchaseOrderJobReservationDto | null;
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
