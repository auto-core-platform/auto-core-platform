import { applyDecorators } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, Max, Min, ValidateIf } from 'class-validator';
import { MAX_STOCK_LEVEL_QUANTITY } from '../catalog-item-stock-level.js';

/** Optional stock level quantity (AUT-3142): omitted keeps the value, null clears it. */
export function StockLevelQuantity(description: string): PropertyDecorator {
  return applyDecorators(
    ApiPropertyOptional({ type: Number, nullable: true, description }),
    ValidateIf((_, value) => value !== undefined && value !== null),
    IsNumber({ maxDecimalPlaces: 3 }),
    Min(0),
    Max(MAX_STOCK_LEVEL_QUANTITY),
  );
}
