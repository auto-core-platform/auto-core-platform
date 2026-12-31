import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_STOCK_QUANTITY_PER_BOOKING } from '../../../inventory/stock-quantity-limit.js';

const RETURN_REASON_MAX = 500;

export class ReturnSalesDeliveryDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  delivery_line_id!: string;

  @ApiProperty({ minimum: 0.001, maximum: MAX_STOCK_QUANTITY_PER_BOOKING })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(MAX_STOCK_QUANTITY_PER_BOOKING)
  quantity!: number;

  @ApiProperty({
    description: 'Why the goods came back (mandatory).',
    maxLength: RETURN_REASON_MAX,
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(RETURN_REASON_MAX)
  reason!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Storage bin the goods go into; required for a line with an article, not allowed for any other line.',
  })
  @IsOptional()
  @IsUUID()
  location_id?: string;
}
