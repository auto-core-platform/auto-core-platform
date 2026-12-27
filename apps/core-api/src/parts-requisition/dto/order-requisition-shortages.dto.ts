import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayNotEmpty,
  IsArray,
  IsNumber,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateNested,
  IsBoolean,
} from 'class-validator';
import { PartsRequisitionItemDto } from './create-parts-requisition.dto.js';

export class OrderRequisitionShortageItemDto extends PartsRequisitionItemDto {
  @ApiProperty({
    description:
      'Clerk-confirmed unit cost for this shortage line. Must be a JSON number.',
    example: 10.5,
    minimum: 0,
    maximum: 99999999.99,
    type: 'number',
  })
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(99999999.99)
  unitCost!: number;
}

export class OrderRequisitionShortagesDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  vendorId!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Open draft purchase order of the same vendor and active site to extend. Omit to create a new order.',
  })
  @IsOptional()
  @IsUUID()
  purchaseOrderId?: string;

  @ApiProperty({ type: [OrderRequisitionShortageItemDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => OrderRequisitionShortageItemDto)
  items!: OrderRequisitionShortageItemDto[];

  @ApiPropertyOptional({
    description:
      'The user confirmed ordering parts of a brand the supplier is not assigned (VENDOR_BRAND_NOT_SUPPORTED).',
  })
  @IsOptional()
  @IsBoolean()
  confirmOtherBrands?: boolean;
}
