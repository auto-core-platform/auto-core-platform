import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, IsUUID, Min } from 'class-validator';
import {
  MAX_LINE_ITEM_QUANTITY,
  MaxLineItemQuantity,
} from './line-item-limits.js';

export class ReduceIssuedPartLineDto {
  @ApiProperty({
    minimum: 0.001,
    maximum: MAX_LINE_ITEM_QUANTITY,
    description: 'New quantity of the line, below the issued quantity.',
  })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @MaxLineItemQuantity()
  quantity!: number;

  @ApiProperty({
    minimum: 0.001,
    maximum: MAX_LINE_ITEM_QUANTITY,
    description:
      'Issued quantity the user saw (consumedQty of the line). The difference to the new quantity goes back to stock.',
  })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @MaxLineItemQuantity()
  issuedQuantity!: number;

  @ApiProperty({
    format: 'uuid',
    description: 'Bin the returned parts go into.',
  })
  @IsUUID()
  returnLocationId!: string;
}

export class ReduceIssuedPartLineResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'New quantity of the line.' })
  quantity!: number;

  @ApiProperty({ description: 'Quantity that went back to stock.' })
  returned!: number;
}
