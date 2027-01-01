import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsOptional,
  IsUUID,
} from 'class-validator';
import { StockLevelQuantity } from './stock-level-quantity.js';

/** Most parts one bulk change of the stock limits takes. */
const MAX_BULK_STOCK_LEVEL_ITEMS = 500;

export class BulkStockLevelDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'Site the values are changed for; other sites stay as they are',
  })
  @IsUUID('all')
  siteId!: string;

  @ApiProperty({
    type: [String],
    format: 'uuid',
    minItems: 1,
    maxItems: MAX_BULK_STOCK_LEVEL_ITEMS,
    uniqueItems: true,
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_BULK_STOCK_LEVEL_ITEMS)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  itemIds!: string[];

  @StockLevelQuantity(
    'Minimum stock at the site. Omitted keeps the value of each part, null removes both values.',
  )
  min_stock?: number | null;

  @StockLevelQuantity(
    'Quantity to refill up to, not below the minimum. Omitted keeps the value of each part, null clears it.',
  )
  refill_to?: number | null;

  @ApiPropertyOptional({
    description: 'Only count what would change, write nothing',
  })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}

export class BulkStockLevelFailureDto {
  @ApiProperty({ format: 'uuid' })
  itemId!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'null when the part is unknown',
  })
  sku!: string | null;

  @ApiProperty({
    description:
      'CATALOG_ITEM_NOT_FOUND, INVENTORY_STOCK_LEVEL_INVALID, STOCK_QUANTITY_NOT_WHOLE or CATALOG_ITEM_INACTIVE',
  })
  code!: string;
}

export class BulkStockLevelResponseDto {
  @ApiProperty({ description: 'False for a dry run' })
  applied!: boolean;

  @ApiProperty({ description: 'Parts that had no values at the site' })
  created!: number;

  @ApiProperty()
  changed!: number;

  @ApiProperty({ description: 'Parts that lose both values' })
  removed!: number;

  @ApiProperty()
  unchanged!: number;

  @ApiProperty({
    type: [BulkStockLevelFailureDto],
    description: 'Parts that were left as they are; the others are changed',
  })
  failed!: BulkStockLevelFailureDto[];
}
