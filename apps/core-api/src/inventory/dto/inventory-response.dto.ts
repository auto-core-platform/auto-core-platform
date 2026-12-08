import { ApiProperty } from '@nestjs/swagger';
import {
  StockAdjustmentReason,
  StockAdjustmentValueSource,
  TransactionType,
} from '@prisma/client';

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

export class InventoryVendorCostDto {
  @ApiProperty()
  vendor_id!: string;

  @ApiProperty({ description: 'Latest supplier unit cost (net)' })
  last_cost!: number;
}

export class InventoryItemResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  sku!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  brand!: string;

  @ApiProperty({ type: Number, required: false, nullable: true })
  brand_id?: number | null;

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

  @ApiProperty()
  warehouse_location!: string;

  @ApiProperty({ type: String, nullable: true, required: false })
  default_location?: string | null;

  @ApiProperty({ type: 'integer', format: 'int64' })
  revision!: number;
}

/** Detail always carries `cost_price` (0 when unset); the list returns null when unset. */
export class InventoryItemDetailResponseDto extends InventoryItemResponseDto {}

export class InventoryTransactionItemDto {
  @ApiProperty()
  sku!: string;

  @ApiProperty()
  name!: string;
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
  reversal_of_transaction_id?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  reversed_by_transaction_id?: string | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty({ type: InventoryTransactionItemDto })
  item!: InventoryTransactionItemDto;

  @ApiProperty({ type: InventoryTransactionLocationDto })
  location!: InventoryTransactionLocationDto;
}

export class AdjustmentValuationResponseDto {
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

  @ApiProperty({ type: Number, required: false, nullable: true })
  brand_id?: number | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  revenue_group_id?: number | null;

  @ApiProperty({ type: 'integer', format: 'int64' })
  revision!: number;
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
}
