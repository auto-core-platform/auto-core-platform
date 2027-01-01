import { ApiProperty } from '@nestjs/swagger';
import { ListCursorPageMetaDto } from '../../common/dto/list-cursor-response.dto.js';
import {
  StockAdjustmentReason,
  StockAdjustmentValueSource,
  TransactionType,
} from '@prisma/client';
import { InventoryCostSummaryDto } from './inventory-cost-summary.dto.js';
import { InventoryMovementSummaryDto } from './inventory-movement-summary.dto.js';

export class AvailabilityCheckResultDto {
  @ApiProperty()
  sku!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  brand!: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  original_sku?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  suggested_sku?: string | null;

  @ApiProperty()
  quantity_on_hand!: number;

  @ApiProperty()
  quantity_reserved!: number;

  @ApiProperty()
  quantity_available!: number;

  @ApiProperty()
  is_superseded!: boolean;
}

export class SimilarSkuItemDto {
  @ApiProperty()
  itemId!: string;

  @ApiProperty()
  sku!: string;

  @ApiProperty({ type: Number, nullable: true })
  brandId!: number | null;

  @ApiProperty()
  unit!: string;

  @ApiProperty({ description: 'Sellable stock at the active site' })
  quantityAvailable!: number;
}

export class SkuLookupResultDto {
  @ApiProperty()
  exists!: boolean;

  @ApiProperty({ type: String, nullable: true })
  itemId!: string | null;

  @ApiProperty({ description: 'The part with this number is deactivated' })
  inactive!: boolean;

  @ApiProperty({ type: [SimilarSkuItemDto] })
  similar!: SimilarSkuItemDto[];
}

export class InventoryVendorCostDto {
  @ApiProperty()
  vendor_id!: string;

  @ApiProperty({ description: 'Latest supplier unit cost (net)' })
  last_cost!: number;
}

export class InventoryBrandVendorDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

export class InventoryDefaultLocationDto {
  @ApiProperty({ type: String, nullable: true })
  warehouse_root_id!: string | null;

  @ApiProperty()
  location_id!: string;
}

export class InventorySuccessorRefDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  sku!: string;
}

export class InventoryAvailableSuccessorDto extends InventorySuccessorRefDto {
  @ApiProperty({ description: 'Available quantity at the active site' })
  quantity_available!: number;
}

export class InventoryOnOrderSourceDto {
  @ApiProperty({ enum: ['PURCHASE_ORDER', 'STOCK_TRANSFER'] })
  kind!: 'PURCHASE_ORDER' | 'STOCK_TRANSFER';

  @ApiProperty()
  id!: string;

  @ApiProperty({ description: 'Order or transfer number' })
  number!: string;

  @ApiProperty({ description: 'Open quantity (not yet received)' })
  quantity!: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Supplier (order) or origin site (transfer)',
  })
  partner_name!: string | null;
}

export class InventoryItemResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({
    required: false,
    description: 'Deactivated part',
  })
  inactive?: boolean;

  @ApiProperty({
    required: false,
    description:
      'Deactivated part with stock left at any site: sellable, "Auslaufteil"',
  })
  discontinued?: boolean;

  @ApiProperty()
  sku!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  brand!: string;

  @ApiProperty({ type: Number, required: false, nullable: true })
  brand_id?: number | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  revenue_group_id?: number | null;

  @ApiProperty({ required: false, description: 'AUT-644: set only if true.' })
  is_exchange_part?: boolean;

  @ApiProperty({ type: String, required: false, nullable: true })
  core_charge_net?: string | null;

  @ApiProperty({ required: false, description: 'AUT-644: set only if true.' })
  is_starter_battery?: boolean;

  @ApiProperty({
    type: [InventoryBrandVendorDto],
    required: false,
    description:
      'Vendors supplying the brand; only set when notVendorId is used.',
  })
  brand_vendors?: InventoryBrandVendorDto[];

  @ApiProperty()
  price!: number;

  @ApiProperty({ type: Number, required: false, nullable: true })
  cost_price?: number | null;

  @ApiProperty({ type: [InventoryVendorCostDto], required: false })
  vendor_costs?: InventoryVendorCostDto[];

  @ApiProperty({ enum: ['IN_STOCK', 'OUT_OF_STOCK', 'SUPERSEDED'] })
  status!: 'IN_STOCK' | 'OUT_OF_STOCK' | 'SUPERSEDED';

  @ApiProperty()
  quantity_available!: number;

  /** Shelf stock at the active site, reserved pieces included; list rows only. */
  @ApiProperty({ required: false })
  quantity_on_hand?: number;

  @ApiProperty({
    required: false,
    description:
      'Set when a bin is reserved above on-hand and availability is shown as 0 (AUT-3123)',
  })
  availability_clamped?: boolean;

  @ApiProperty({ description: 'Unit of measure (pcs, l, m, kg, set)' })
  unit!: string;

  @ApiProperty({ type: String, nullable: true })
  warehouse_location!: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    required: false,
    description:
      'Available quantity on the shown bin (warehouse filter aware).',
  })
  warehouse_location_quantity?: number | null;

  @ApiProperty({
    required: false,
    description: 'Further bins with available stock.',
  })
  warehouse_location_more?: number;

  @ApiProperty({ type: String, nullable: true, required: false })
  default_location?: string | null;

  @ApiProperty({ type: [InventoryDefaultLocationDto], required: false })
  default_locations?: InventoryDefaultLocationDto[];

  @ApiProperty({
    type: Number,
    required: false,
    nullable: true,
    description: 'Minimum stock at the active site.',
  })
  min_stock?: number | null;

  @ApiProperty({
    type: Number,
    required: false,
    nullable: true,
    description: 'Stock to refill up to at the active site.',
  })
  refill_to?: number | null;

  @ApiProperty({ type: 'integer', format: 'int64' })
  revision!: number;

  @ApiProperty({
    required: false,
    description:
      'Open quantity on order or in transit to this site (sent purchase orders, shipped transfers)',
  })
  quantity_on_order?: number;

  @ApiProperty({ type: [InventoryOnOrderSourceDto], required: false })
  on_order_sources?: InventoryOnOrderSourceDto[];

  @ApiProperty({
    type: InventorySuccessorRefDto,
    required: false,
    nullable: true,
    description: 'Direct successor (only set for superseded items)',
  })
  superseded_by?: InventorySuccessorRefDto | null;

  @ApiProperty({
    type: () => InventoryItemResponseDto,
    required: false,
    description:
      'End of the supersession chain as a full part; only when asked for (part search of sales orders)',
  })
  successor_item?: InventoryItemResponseDto;
}

/** Detail always carries `cost_price` (0 when unset); the list returns null when unset. */
export class InventoryItemDetailResponseDto extends InventoryItemResponseDto {
  @ApiProperty({
    type: InventoryAvailableSuccessorDto,
    required: false,
    nullable: true,
    description: 'End of the supersession chain with its available quantity',
  })
  available_successor?: InventoryAvailableSuccessorDto | null;

  @ApiProperty({ type: String, nullable: true })
  ean!: string | null;

  @ApiProperty({ type: [String] })
  oem_numbers!: string[];

  @ApiProperty({
    description:
      'True once stock, reservations, open orders or movements exist: the unit can no longer change (AUT-2554).',
  })
  unit_locked!: boolean;

  @ApiProperty({
    type: InventoryCostSummaryDto,
    required: false,
    description:
      'Purchase figures of the active legal entity; only with vehicle_stock.cost.read',
  })
  cost_summary?: InventoryCostSummaryDto;

  @ApiProperty({
    type: InventoryMovementSummaryDto,
    required: false,
    description:
      'Issues and receipts at the active site beside the figures from before ACP; only when such figures were taken over',
  })
  movement_summary?: InventoryMovementSummaryDto;
}

export class InventoryTransactionItemDto {
  @ApiProperty()
  sku!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ description: 'Unit of measure (pcs, l, m, kg, set)' })
  unit!: string;
}

export class InventoryTransactionLocationDto {
  @ApiProperty()
  name!: string;

  @ApiProperty()
  code!: string;
}

export const LEDGER_REFERENCE_KINDS = [
  'MANUAL_RECEIPT',
  'MANUAL_ADJUSTMENT',
  'MANUAL_REVERSAL',
  'REVALUATION',
  'OPENING_STOCK',
  'TRANSFER',
  'STOCK_TRANSFER',
  'PURCHASE_ORDER',
  'INVENTORY_COUNT',
  'INVOICE',
  'CREDIT_NOTE',
  'DELIVERY_NOTE',
  'SALES_DELIVERY',
  'WORK_ORDER',
  'OTHER',
] as const;

export class InventoryTransactionReferenceDto {
  @ApiProperty({
    enum: LEDGER_REFERENCE_KINDS,
    enumName: 'LedgerReferenceKind',
  })
  kind!: (typeof LEDGER_REFERENCE_KINDS)[number];

  @ApiProperty({ type: String, nullable: true })
  number!: string | null;

  @ApiProperty({ type: String, nullable: true })
  document_id!: string | null;
}

export class InventoryTransactionResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  quantity!: string;

  @ApiProperty({ enum: TransactionType, enumName: 'TransactionType' })
  type!: TransactionType;

  @ApiProperty({ type: String, required: false, nullable: true })
  reference_id?: string | null;

  @ApiProperty({ type: InventoryTransactionReferenceDto, required: false })
  reference?: InventoryTransactionReferenceDto;

  @ApiProperty({ type: String, required: false, nullable: true })
  cost_basis?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  extended_value?: string | null;

  @ApiProperty({
    enum: StockAdjustmentReason,
    enumName: 'StockAdjustmentReason',
    required: false,
    nullable: true,
  })
  reason?: StockAdjustmentReason | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  note?: string | null;

  @ApiProperty({
    enum: StockAdjustmentValueSource,
    enumName: 'StockAdjustmentValueSource',
    required: false,
    nullable: true,
  })
  value_source?: StockAdjustmentValueSource | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  override_reason?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  created_by_user_id?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  created_by_name?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  balance_after?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  reversal_of_transaction_id?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  reversed_by_transaction_id?: string | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'Accounting day (YYYY-MM-DD) of a stocktake difference; null = the day of createdAt.',
  })
  posting_date?: string | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty({ type: InventoryTransactionItemDto })
  item!: InventoryTransactionItemDto;

  @ApiProperty({ type: InventoryTransactionLocationDto })
  location!: InventoryTransactionLocationDto;
}

export class InventoryTransactionPageResponseDto {
  @ApiProperty({ type: [InventoryTransactionResponseDto] })
  data!: InventoryTransactionResponseDto[];

  @ApiProperty({ type: () => ListCursorPageMetaDto })
  meta!: ListCursorPageMetaDto;
}

export class AdjustmentValuationResponseDto {
  /** On-hand quantity of the item at the requested bin (0 when no stock row exists). */
  @ApiProperty()
  quantityOnHand!: string;

  @ApiProperty({ type: String, nullable: true })
  unitCost!: string | null;

  @ApiProperty({
    enum: StockAdjustmentValueSource,
    enumName: 'StockAdjustmentValueSource',
  })
  valueSource!: StockAdjustmentValueSource;

  @ApiProperty()
  canOverrideValue!: boolean;
}

export class CatalogItemResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  sku!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  cost_price!: string | null;

  @ApiProperty()
  retail_price!: string;

  @ApiProperty()
  unit!: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  ean?: string | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  brand_id?: number | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  revenue_group_id?: number | null;

  @ApiProperty({ required: false })
  is_exchange_part?: boolean;

  @ApiProperty({ type: String, required: false, nullable: true })
  core_charge_net?: string | null;

  @ApiProperty({ required: false })
  is_starter_battery?: boolean;

  @ApiProperty({ type: 'integer', format: 'int64' })
  revision!: number;
}

export class InventoryTransferReservationDto {
  @ApiProperty()
  transfer_id!: string;

  @ApiProperty()
  transfer_number!: string;

  @ApiProperty()
  quantity!: number;
}

export class InventoryStockByLocationDto {
  @ApiProperty()
  location_id!: string;

  @ApiProperty()
  location_code!: string;

  @ApiProperty()
  location_name!: string;

  @ApiProperty({ description: 'Quantity on hand in this bin' })
  quantity_on_hand!: number;

  @ApiProperty({ description: 'Quantity reserved in this bin' })
  quantity_reserved!: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  last_movement_at!: string | null;

  @ApiProperty({
    type: [InventoryTransferReservationDto],
    description:
      'Part of the reserved quantity held by approved stock transfers',
  })
  transfer_reservations!: InventoryTransferReservationDto[];
}

export class InventoryOtherSiteStockDto {
  @ApiProperty()
  site_id!: string;

  @ApiProperty()
  site_code!: string;

  @ApiProperty()
  site_name!: string;

  @ApiProperty({
    description: 'Available quantity at this site (staging/transit excluded)',
  })
  quantity_available!: number;
}

export class InventorySiteItemSalesHoldDto {
  @ApiProperty()
  order_id!: string;

  @ApiProperty()
  order_number!: string;

  @ApiProperty()
  quantity!: number;
}

export class InventorySiteItemStockDto {
  @ApiProperty()
  catalog_item_id!: string;

  @ApiProperty({
    description:
      'Available quantity at the requested site (staging/transit excluded); 0 when none',
  })
  quantity_available!: number;

  @ApiProperty({
    type: [InventorySiteItemSalesHoldDto],
    description: 'Sales orders holding the part at the requested site',
  })
  sales_holds!: InventorySiteItemSalesHoldDto[];
}
