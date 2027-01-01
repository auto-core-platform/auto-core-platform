import { PriceSource } from '@prisma/client';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  DiscountType,
  InvoiceLineKind,
  InvoiceStatus,
  SalesOrderStatus,
} from '@prisma/client';
import { ListCursorPageMetaDto } from '../../../common/dto/list-cursor-response.dto.js';
import { PaginationMetaDto } from '../../../common/dto/paginated-response.dto.js';
import { CatalogItemResponseDto } from '../../../inventory/dto/inventory-response.dto.js';
import { CustomerResponseDto } from '../../../customer/dto/customer-response.dto.js';
import { CustomerVehicleReferenceDto } from '../../dto/customer-vehicle-reference.dto.js';
import { SalesDeliveryDetailDto } from '../../delivery/dto/sales-delivery-detail.dto.js';

export class SalesOrderInvoiceSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  invoice_number?: string | null;

  @ApiProperty({
    required: false,
    description: 'Draft number, shown until an invoice number is assigned.',
  })
  draft_number?: string;

  @ApiProperty({ enum: InvoiceStatus, enumName: 'InvoiceStatus' })
  status!: InvoiceStatus;
}

export class SalesOrderLinkDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  order_number!: string;
}

export class SalesOrderItemResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  catalog_item_id?: string | null;

  @ApiProperty({ description: 'Labor line: quantity is hours.' })
  is_labor!: boolean;

  @ApiProperty({
    type: () => CatalogItemResponseDto,
    required: false,
    nullable: true,
  })
  catalog_item?: CatalogItemResponseDto | null;

  @ApiProperty()
  description!: string;

  @ApiProperty({ type: String, example: '1.00' })
  quantity!: string;

  @ApiProperty({ type: String, example: '10.00' })
  unit_price!: string;

  @ApiProperty({ type: String, example: '10.00' })
  total!: string;

  @ApiProperty()
  tax_rate!: number;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '35.00',
    description:
      'Set on a line that is billed at a gross price (loaner fee); totals must add up this price.',
  })
  gross_unit_price?: string | null;

  @ApiPropertyOptional({
    description:
      'The net value of the line is under the cost of the part. The cost itself needs stock.cost.read.',
  })
  below_cost?: boolean;

  @ApiPropertyOptional({ type: String, nullable: true })
  replaces_item_no?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  replacement_list_price?: string | null;

  @ApiProperty({
    enum: DiscountType,
    enumName: 'DiscountType',
    required: false,
    nullable: true,
  })
  line_discount_type?: DiscountType | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    example: '10.00',
  })
  line_discount_value?: string | null;

  @ApiPropertyOptional({
    enum: PriceSource,
    enumName: 'PriceSource',
    nullable: true,
  })
  price_source?: PriceSource | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  price_group_code?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  price_rule_name?: string | null;

  @ApiProperty({
    type: String,
    required: false,
    example: '0.000',
    description: 'Picked quantity still reserved on the pick location.',
  })
  picked_quantity?: string;

  @ApiPropertyOptional({
    type: String,
    description: 'AUT-3363: held on a bin for this line, not yet set aside',
  })
  reserved_quantity?: string;

  @ApiPropertyOptional({
    enum: InvoiceLineKind,
    enumName: 'InvoiceLineKind',
    nullable: true,
    description: 'AUT-4908: exchange part, core charge or battery deposit.',
  })
  line_kind?: InvoiceLineKind | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'AUT-4908: the part line of a core or deposit line. The server maintains such lines; do not send them back.',
  })
  linked_line_id?: string | null;

  @ApiPropertyOptional({
    description: 'AUT-4908: the part is a starter battery.',
  })
  starter_battery?: boolean;

  @ApiPropertyOptional({ type: String, nullable: true })
  core_charge_unit_net?: string | null;

  @ApiPropertyOptional()
  core_charge_removed?: boolean;

  @ApiPropertyOptional({ type: String, nullable: true })
  deposit_unit_net?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'AUT-4908: old batteries returned; null = not answered.',
  })
  returned_core_quantity?: string | null;
}

export class ReleaseSalesOrderPicksResponseDto {
  @ApiProperty({ type: String, example: '3.000' })
  released_quantity!: string;
}

export class SalesOrderResponseDto extends CustomerVehicleReferenceDto {
  @ApiProperty({ type: String, required: false, nullable: true })
  bill_to_customer_id?: string | null;

  @ApiProperty({
    type: () => CustomerResponseDto,
    required: false,
    nullable: true,
    description: 'Invoice recipient, when it is not the ordering customer.',
  })
  bill_to_customer?: CustomerResponseDto | null;

  @ApiPropertyOptional({
    description: 'A server price differs from the one the client sent.',
  })
  price_changed?: boolean;

  @ApiProperty()
  id!: string;

  @ApiProperty()
  order_number!: string;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description: 'The site the order belongs to; its stock is booked there.',
  })
  site_id?: string | null;

  @ApiProperty({ enum: SalesOrderStatus, enumName: 'SalesOrderStatus' })
  status!: SalesOrderStatus;

  @ApiProperty({ type: String, example: '100.00' })
  total_amount!: string;

  @ApiPropertyOptional({
    enum: ['AT', 'DE'],
    description:
      'AUT-4908: country of the legal entity, set when the order has a starter battery.',
  })
  core_line_country?: 'AT' | 'DE';

  @ApiProperty({ type: String, required: false, nullable: true })
  notes?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: "AUT-4910: the customer's order number.",
  })
  payer_order_number?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  cancel_reason?: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    required: false,
    nullable: true,
  })
  cancelled_at?: Date | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    required: false,
    nullable: true,
    description: 'Last day a quote holds its prices.',
  })
  quote_valid_until?: Date | null;

  @ApiProperty({ type: [SalesOrderItemResponseDto] })
  items!: SalesOrderItemResponseDto[];

  @ApiProperty({
    type: String,
    required: false,
    example: 'S:SO-2026-001',
    description: 'The number the autoscan scanner reads from the order print.',
  })
  scanner_number?: string;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description: 'Code 128 SVG of `scanner_number`.',
  })
  scanner_barcode_svg?: string | null;

  @ApiProperty({
    type: () => SalesOrderInvoiceSummaryDto,
    required: false,
    nullable: true,
  })
  invoice?: SalesOrderInvoiceSummaryDto | null;

  @ApiProperty({
    type: () => SalesOrderLinkDto,
    required: false,
    nullable: true,
    description: 'The order this follow-up order took its quantities from.',
  })
  follow_up_of?: SalesOrderLinkDto | null;

  @ApiProperty({
    type: () => SalesOrderLinkDto,
    isArray: true,
    required: false,
    description: 'Follow-up orders with the quantities not delivered here.',
  })
  follow_ups?: SalesOrderLinkDto[];

  @ApiProperty({
    type: () => SalesDeliveryDetailDto,
    required: false,
    nullable: true,
    description:
      'The handover with its delivery note number, returns and open amounts; not part of list rows.',
  })
  delivery?: SalesDeliveryDetailDto | null;

  @ApiPropertyOptional({
    description:
      'The order can be handed over for a collective invoice; only on the single order.',
  })
  handover_offered?: boolean;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty({
    required: false,
    description: 'Version of the order; send it back as `expectedUpdatedAt`.',
  })
  updatedAt?: Date;
}

export class SalesOrderPaginatedResponseDto {
  @ApiProperty({ type: [SalesOrderResponseDto] })
  data!: SalesOrderResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}

export class SalesOrderCursorPageResponseDto {
  @ApiProperty({ type: [SalesOrderResponseDto] })
  data!: SalesOrderResponseDto[];

  @ApiProperty({ type: ListCursorPageMetaDto })
  meta!: ListCursorPageMetaDto;
}
