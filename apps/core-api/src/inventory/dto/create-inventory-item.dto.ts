import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsString,
  IsNumber,
  IsOptional,
  Min,
  Max,
  IsInt,
  IsUUID,
  ValidateNested,
  ArrayMaxSize,
  IsArray,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { MAX_STOCK_QUANTITY_PER_BOOKING } from '../stock-quantity-limit.js';
import { INVENTORY_UNITS } from '../inventory-unit.js';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import {
  CATALOG_ITEM_NAME_ERROR_CODES,
  CATALOG_ITEM_NAME_MAX_LENGTH,
  CATALOG_ITEM_SKU_ERROR_CODES,
  CATALOG_ITEM_SKU_MAX_LENGTH,
} from './inventory-item-text.js';
import { InventoryPrice } from './inventory-price.js';
import { UNIT_PRICE_DECIMALS } from '../../common/utils/unit-price.js';
import { StockLevelQuantity } from './stock-level-quantity.js';
import {
  CATALOG_ITEM_EAN_MAX_LENGTH,
  CATALOG_ITEM_OEM_NUMBER_MAX_LENGTH,
  CATALOG_ITEM_OEM_NUMBERS_MAX,
} from '../catalog-item-numbers.js';

export class InitialStockDto {
  @IsUUID()
  locationId!: string;

  @IsNumber()
  @Min(0.001)
  @Max(MAX_STOCK_QUANTITY_PER_BOOKING)
  quantity!: number;
}

export class CreateInventoryItemDto {
  @TrimmedNonEmptyString(
    CATALOG_ITEM_SKU_MAX_LENGTH,
    CATALOG_ITEM_SKU_ERROR_CODES,
  )
  sku!: string;

  @TrimmedNonEmptyString(
    CATALOG_ITEM_NAME_MAX_LENGTH,
    CATALOG_ITEM_NAME_ERROR_CODES,
  )
  name!: string;

  @InventoryPrice(UNIT_PRICE_DECIMALS)
  cost_price!: number;

  @InventoryPrice()
  retail_price!: number;

  @ApiPropertyOptional({
    description:
      'Exchange part (Austauschteil): a core charge line is proposed.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  is_exchange_part?: boolean;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Net core charge (Pfand) per unit; null clears it.',
  })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99_999_999)
  core_charge_net?: number | null;

  @ApiPropertyOptional()
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  is_starter_battery?: boolean;

  @ApiPropertyOptional({
    enum: INVENTORY_UNITS,
    default: 'pcs',
    description: 'Unit of measure; defaults to pcs.',
  })
  @IsString()
  @IsOptional()
  unit?: string;

  @IsInt()
  @IsOptional()
  brandId?: number;

  @IsInt()
  @Min(1)
  @IsOptional()
  revenue_group_id?: number;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Barcode (EAN/GTIN), unique within the tenant.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(CATALOG_ITEM_EAN_MAX_LENGTH)
  ean?: string | null;

  @ApiPropertyOptional({
    type: [String],
    description: 'OEM numbers.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(CATALOG_ITEM_OEM_NUMBERS_MAX)
  @IsString({ each: true })
  @MaxLength(CATALOG_ITEM_OEM_NUMBER_MAX_LENGTH, { each: true })
  oem_numbers?: string[];

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Successor article that replaces this one.',
  })
  @IsOptional()
  @IsUUID()
  superseded_by_id?: string | null;

  @ApiPropertyOptional({
    description:
      'Create although an item of the same brand has a number that differs only in separators.',
  })
  @IsBoolean()
  @IsOptional()
  confirm_similar_sku?: boolean;

  /** Optional opening stock, booked in the same transaction as the create (same ledger path as "receive"). */
  @IsOptional()
  @ValidateNested()
  @Type(() => InitialStockDto)
  initial_stock?: InitialStockDto;

  @StockLevelQuantity(
    'Minimum stock at the active site. Omitted keeps the value, null clears it.',
  )
  min_stock?: number | null;

  @StockLevelQuantity(
    'Stock to refill up to at the active site; needs a minimum and must not be below it.',
  )
  refill_to?: number | null;
}
