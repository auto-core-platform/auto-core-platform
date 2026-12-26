import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_STOCK_QUANTITY_PER_BOOKING } from '../stock-quantity-limit.js';

export class ReceiveInventoryStockDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  locationId!: string;

  @ApiProperty({ minimum: 0.001, maximum: MAX_STOCK_QUANTITY_PER_BOOKING })
  @IsNumber()
  @Min(0.001)
  quantity!: number;

  /** Optional Einstandspreis per unit; defaults to the automatic valuation. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(1_000_000)
  unitCost?: number;

  /** Optional delivery note / reference; defaults to `manual-receipt`. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(100)
  reference?: string;

  /** Book although this delivery note number is already booked for the part (partial delivery). */
  @IsOptional()
  @IsBoolean()
  confirmDuplicateDeliveryNote?: boolean;

  /**
   * Customer return for this finalized credit note: the receipt is referenced by the credit note number
   * (`reference` is ignored) and cannot exceed the credited quantity that is still open.
   */
  @IsOptional()
  @IsUUID()
  creditNoteId?: string;
}
