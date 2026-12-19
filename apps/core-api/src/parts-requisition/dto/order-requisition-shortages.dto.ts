import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayNotEmpty,
  IsArray,
  IsInt,
  IsNumber,
  IsUUID,
  Max,
  Min,
  ValidateNested,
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
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999.99)
  unitCost!: number;
}

export class OrderRequisitionShortagesDto {
  @ApiProperty({
    description: 'Vehicle-make Brand the shortages belong to.',
    example: 1,
  })
  @IsInt()
  @Min(1)
  @Max(2147483647)
  vehicleMakeBrandId!: number;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  vendorId!: string;

  @ApiProperty({ type: [OrderRequisitionShortageItemDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => OrderRequisitionShortageItemDto)
  items!: OrderRequisitionShortageItemDto[];
}
