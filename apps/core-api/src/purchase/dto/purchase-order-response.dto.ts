import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ListCursorPageMetaDto } from '../../common/dto/list-cursor-response.dto.js';
import { PaginationMetaDto } from '../../common/dto/paginated-response.dto.js';
import {
  PartsReservationStatus,
  PurchaseOrderStatus,
  SalesPartCancelDecision,
} from '@prisma/client';
import { CatalogItemResponseDto } from '../../inventory/dto/inventory-response.dto.js';
import { VendorResponseDto } from '../../vendor/dto/vendor-response.dto.js';
import {
  RECEIPT_REVERSAL_BLOCKS,
  type ReceiptReversalBlock,
} from '../purchase-receipt-reversal.plan.js';

export class PurchaseOrderJobReservationDto {
  @ApiProperty({
    enum: PartsReservationStatus,
    enumName: 'PartsReservationStatus',
  })
  status!: PartsReservationStatus;

  @ApiProperty({
    description:
      'What the job still waits for; a delivery above it goes to stock.',
  })
  outstandingQuantity!: number;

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

export class PurchaseOrderSalesLinkDto {
  @ApiProperty({ format: 'uuid' })
  salesOrderId!: string;

  @ApiProperty()
  salesOrderNumber!: string;

  @ApiProperty()
  customerName!: string;

  @ApiProperty({ description: 'The customer line or order was cancelled.' })
  lineCancelled!: boolean;

  @ApiProperty({ type: String, enum: SalesPartCancelDecision, nullable: true })
  decision!: SalesPartCancelDecision | null;
}

export class PurchaseOrderReplacementRefDto {
  @ApiProperty()
  replacementId!: string;

  @ApiProperty({ description: 'The other order line.' })
  itemId!: string;

  @ApiProperty()
  sku!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ description: 'Units of the ordered part replaced.' })
  quantity!: number;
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

  @ApiProperty({
    required: false,
    description: 'Ordered units of this line replaced by other parts.',
  })
  quantity_replaced?: number;

  @ApiProperty({
    type: () => [PurchaseOrderReplacementRefDto],
    required: false,
    description: 'New order lines that replace units of this line.',
  })
  replaced_by?: PurchaseOrderReplacementRefDto[];

  @ApiProperty({
    type: () => [PurchaseOrderReplacementRefDto],
    required: false,
    description: 'Order lines this line replaces.',
  })
  replaces?: PurchaseOrderReplacementRefDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    example: '12.50',
    description: 'Purchase price per unit; null while no price is known.',
  })
  unit_cost!: string | null;

  @ApiPropertyOptional({
    description:
      'Received without a price: unit_cost is only an estimate until a posted bill sets it.',
  })
  cost_estimated?: boolean;

  @ApiProperty({
    type: () => PurchaseOrderJobReservationDto,
    nullable: true,
    required: false,
    description:
      'Workshop job this item is reserved for; null for plain stock orders.',
  })
  job_reservation?: PurchaseOrderJobReservationDto | null;

  @ApiProperty({
    type: () => PurchaseOrderSalesLinkDto,
    nullable: true,
    required: false,
    description: 'Counter order this line was ordered for.',
  })
  sales_link?: PurchaseOrderSalesLinkDto | null;
}

export class PurchaseOrderInvoiceRefDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({
    description:
      'Internal ER number, or the vendor invoice number while the bill is a draft.',
  })
  number!: string;
}

export class PurchaseOrderDeliverySiteDto {
  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  address_street!: string | null;

  @ApiProperty({ type: String, nullable: true })
  address_zip!: string | null;

  @ApiProperty({ type: String, nullable: true })
  address_city!: string | null;
}

export class PurchaseOrderResponseDto {
  @ApiProperty()
  id!: string;

  @ApiPropertyOptional({
    description: 'Created by a goods receipt without a purchase order.',
  })
  without_order?: boolean;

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

  @ApiPropertyOptional({
    description:
      'List search only: why the order matches when neither number nor supplier name says so (e.g. delivery note).',
  })
  search_match?: string;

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

  @ApiPropertyOptional({
    description:
      'Changed or cancelled after sending and the vendor was not told yet.',
  })
  supplier_change_pending?: boolean;

  @ApiProperty({
    type: [PurchaseOrderInvoiceRefDto],
    required: false,
    description:
      'Purchase bills (not cancelled) billing lines of this order. Detail only.',
  })
  invoices?: PurchaseOrderInvoiceRefDto[];

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When the order was cancelled (status CANCELLED).',
  })
  cancelled_at?: Date | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Reason given when the order was cancelled.',
  })
  cancel_reason?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Remark to the supplier, printed on the PDF and e-mail.',
  })
  supplier_note?: string | null;

  @ApiPropertyOptional({
    type: () => PurchaseOrderDeliverySiteDto,
    nullable: true,
    description: 'Ordering site (delivery address). Detail only.',
  })
  site?: PurchaseOrderDeliverySiteDto | null;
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

  @ApiProperty({ type: String, nullable: true })
  name!: string | null;
}

export class PurchaseReceiptReversedResponseDto {
  @ApiProperty()
  at!: Date;

  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;

  @ApiProperty({ type: () => PurchaseReceiptUserResponseDto, nullable: true })
  by!: PurchaseReceiptUserResponseDto | null;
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

  @ApiProperty({
    type: () => PurchaseReceiptReversedResponseDto,
    nullable: true,
    description: 'Set when the receipt was taken back.',
  })
  reversed!: PurchaseReceiptReversedResponseDto | null;

  @ApiProperty({
    enum: RECEIPT_REVERSAL_BLOCKS,
    nullable: true,
    description: 'Why the receipt cannot be reversed; null when it can.',
  })
  reversal_block!: ReceiptReversalBlock | null;
}
