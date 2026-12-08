import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsNumber, IsOptional, IsUUID, Min } from 'class-validator';
import { MAX_STOCK_QUANTITY_PER_BOOKING } from '../stock-quantity-limit.js';

export class MoveInventoryStockDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  fromLocationId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  toLocationId!: string;

  @ApiProperty({ minimum: 0.001, maximum: MAX_STOCK_QUANTITY_PER_BOOKING })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity!: number;

  @ApiPropertyOptional({ description: 'Make the target bin the default bin.' })
  @IsOptional()
  @IsBoolean()
  setAsDefault?: boolean;
}

export class MoveInventoryStockResponseDto {
  @ApiProperty({ format: 'uuid' })
  movementGroupId!: string;

  @ApiProperty({ format: 'uuid' })
  fromLocationId!: string;

  @ApiProperty({ format: 'uuid' })
  toLocationId!: string;

  @ApiProperty()
  quantity!: string;
}
