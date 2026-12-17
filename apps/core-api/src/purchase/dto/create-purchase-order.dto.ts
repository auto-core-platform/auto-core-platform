import {
  IsString,
  IsNotEmpty,
  ArrayMinSize,
  IsArray,
  ValidateNested,
  IsNumber,
  IsOptional,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { itemsRequiredContext } from './purchase-dto-limits.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class PurchaseOrderItemDto {
  @ApiProperty({
    description: 'Catalog item ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @IsString()
  @IsNotEmpty()
  catalogItemId!: string;

  @ApiProperty({
    description: 'Quantity ordered',
    example: 5,
    minimum: 0.001,
    multipleOf: 0.001,
    type: 'number',
  })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity!: number;

  @ApiPropertyOptional({
    description:
      'Unit cost. Omit (or null) when no purchase price is known yet: the line is created without a price and can be priced later.',
    example: 10.5,
    minimum: 0,
    type: 'number',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  unitCost?: number;
}

export class CreatePurchaseOrderDto {
  @ApiProperty({
    description: 'Vendor ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @IsString()
  @IsNotEmpty()
  vendorId!: string;

  @ApiProperty({
    type: [PurchaseOrderItemDto],
    description: 'Items to include in the purchase order',
  })
  @IsArray()
  @ArrayMinSize(1, itemsRequiredContext('PURCHASE_ORDER_ITEMS_REQUIRED'))
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderItemDto)
  items!: PurchaseOrderItemDto[];
}
