import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, IsUUID, Min } from 'class-validator';
import { MAX_STOCK_QUANTITY_PER_BOOKING } from '../stock-quantity-limit.js';

export class ReceiveInventoryStockDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  locationId!: string;

  @ApiProperty({ minimum: 0.001, maximum: MAX_STOCK_QUANTITY_PER_BOOKING })
  @IsNumber()
  @Min(0.001)
  quantity!: number;
}
