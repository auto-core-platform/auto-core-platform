import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateIf,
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
