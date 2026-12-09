import { Transform } from 'class-transformer';
import {
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ReceiveInventoryStockDto {
  @IsUUID()
  locationId!: string;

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
}
