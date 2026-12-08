import { IsNumber, IsUUID, Max, Min } from 'class-validator';
import { MAX_STOCK_QUANTITY_PER_BOOKING } from './stock-quantity-limit.js';

export class ReceiveInventoryStockDto {
  @IsUUID()
  locationId!: string;

  @IsNumber()
  @Min(0.001)
  @Max(MAX_STOCK_QUANTITY_PER_BOOKING)
  quantity!: number;
}
