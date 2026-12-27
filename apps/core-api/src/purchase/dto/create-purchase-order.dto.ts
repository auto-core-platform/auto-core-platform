import {
  IsString,
  IsNotEmpty,
  IsArray,
  ValidateNested,
  IsNumber,
  IsOptional,
  Min,
  IsBoolean,
} from 'class-validator';
import { Type } from 'class-transformer';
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
  @IsNumber({ maxDecimalPlaces: 4 })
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
    description:
      'Items to include in the purchase order. May be empty: an empty DRAFT is filled in the detail; sending and receiving stay blocked until a line exists.',
  })
  @IsArray()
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
