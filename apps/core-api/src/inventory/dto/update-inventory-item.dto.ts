import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Min } from 'class-validator';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import {
  CATALOG_ITEM_NAME_ERROR_CODES,
  CATALOG_ITEM_NAME_MAX_LENGTH,
  CATALOG_ITEM_SKU_ERROR_CODES,
  CATALOG_ITEM_SKU_MAX_LENGTH,
} from './inventory-item-text.js';

import { INVENTORY_UNITS } from '../inventory-unit.js';
import { InventoryPrice } from './inventory-price.js';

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
  @InventoryPrice()
  cost_price!: number;

  @ApiProperty()
  @InventoryPrice()
  retail_price!: number;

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
}
