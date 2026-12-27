import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsUUID,
  MaxLength,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateIf,
  IsBoolean,
  IsNumber,
} from 'class-validator';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import {
  CATALOG_ITEM_NAME_ERROR_CODES,
  CATALOG_ITEM_NAME_MAX_LENGTH,
  CATALOG_ITEM_SKU_ERROR_CODES,
  CATALOG_ITEM_SKU_MAX_LENGTH,
} from './inventory-item-text.js';

import { INVENTORY_UNITS } from '../inventory-unit.js';
import { InventoryPrice } from './inventory-price.js';
import { UNIT_PRICE_DECIMALS } from '../../common/utils/unit-price.js';
import { StockLevelQuantity } from './stock-level-quantity.js';
import {
  CATALOG_ITEM_EAN_MAX_LENGTH,
  CATALOG_ITEM_OEM_NUMBER_MAX_LENGTH,
  CATALOG_ITEM_OEM_NUMBERS_MAX,
} from '../catalog-item-numbers.js';

export class UpdateInventoryItemDto {
  @ApiProperty()
  @TrimmedNonEmptyString(
    CATALOG_ITEM_SKU_MAX_LENGTH,
    CATALOG_ITEM_SKU_ERROR_CODES,
  )
  sku!: string;

  @ApiProperty()
  @TrimmedNonEmptyString(
    CATALOG_ITEM_NAME_MAX_LENGTH,
    CATALOG_ITEM_NAME_ERROR_CODES,
  )
  name!: string;

  @ApiProperty()
  @InventoryPrice(UNIT_PRICE_DECIMALS)
  cost_price!: number;

  @ApiProperty()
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
    description: 'Unit of measure; omitted keeps the current unit.',
  })
  @IsString()
  @IsOptional()
  unit?: string;

  @ApiPropertyOptional({ type: 'integer' })
  @IsInt()
  @IsOptional()
  brandId?: number;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description:
      'Revenue group of the tenant; omitted keeps the current group, null clears it.',
  })
  @IsInt()
  @Min(1)
  @IsOptional()
  revenue_group_id?: number | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Barcode (EAN/GTIN), unique within the tenant. Omitted keeps the value, null clears it.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(CATALOG_ITEM_EAN_MAX_LENGTH)
  ean?: string | null;

  @ApiPropertyOptional({
    type: [String],
    description: 'OEM numbers. Omitted keeps the list, an empty one clears it.',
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
    description:
      'Successor article that replaces this one. Omitted keeps the value, null clears it.',
  })
  @IsOptional()
  @IsUUID()
  superseded_by_id?: string | null;

  @StockLevelQuantity(
    'Minimum stock at the active site. Omitted keeps the value, null clears it.',
  )
  min_stock?: number | null;

  @StockLevelQuantity(
    'Stock to refill up to at the active site; needs a minimum and must not be below it.',
  )
  refill_to?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    description:
      'Item revision the edit is based on. An outdated one is refused with 409 CATALOG_ITEM_CHANGED and nothing is written. Omitted skips the check: the body overwrites the current values.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  revision?: number;
}
