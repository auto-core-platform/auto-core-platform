import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsUUID, Min } from 'class-validator';
import {
  MAX_LINE_ITEM_QUANTITY,
  MaxLineItemQuantity,
} from './line-item-limits.js';

export class ReturnStagedPartLineDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  returnLocationId!: string;

  @ApiPropertyOptional({
    minimum: 0.001,
    maximum: MAX_LINE_ITEM_QUANTITY,
    description:
      'Quantity to return to stock. Omit to return all staged parts on this line.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @MaxLineItemQuantity()
  quantity?: number;
}
