import {
  ArrayMinSize,
  IsArray,
  ValidateNested,
  IsBoolean,
  IsOptional,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { itemsRequiredContext } from './purchase-dto-limits.js';
import { PurchaseOrderItemDto } from './create-purchase-order.dto.js';

export class AddPurchaseOrderItemsDto {
  @ApiProperty({
    type: [PurchaseOrderItemDto],
    description: 'Items to add to the purchase order',
  })
  @IsArray()
  @ArrayMinSize(1, itemsRequiredContext('PURCHASE_ORDER_ITEMS_REQUIRED'))
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderItemDto)
  items!: PurchaseOrderItemDto[];

  @ApiPropertyOptional({
    description:
      'The user confirmed ordering parts of a brand the supplier is not assigned (VENDOR_BRAND_NOT_SUPPORTED).',
  })
  @IsOptional()
  @IsBoolean()
  confirmOtherBrands?: boolean;
}
