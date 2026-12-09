import { Transform, Type } from 'class-transformer';
import {
  IsString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  Min,
  IsInt,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { trimSku } from '../catalog-item-sku.js';
import { TrimText } from '../../common/validation/trimmed-text.js';

export class InitialStockDto {
  @IsUUID()
  locationId!: string;

  @IsNumber()
  @Min(0.001)
  quantity!: number;
}

export class CreateInventoryItemDto {
  @Transform(({ value }: { value: unknown }) => trimSku(value))
  @IsString()
  @IsNotEmpty()
  sku!: string;

  @TrimText()
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsNumber()
  @Min(0)
  cost_price!: number;

  @IsNumber()
  @Min(0)
  retail_price!: number;

  @IsString()
  @IsOptional()
  unit?: string;

  @IsInt()
  @IsOptional()
  brandId?: number;

  @IsInt()
  @IsOptional()
  revenue_group_id?: number;

  /** Optional opening stock, booked in the same transaction as the create (same ledger path as "receive"). */
  @IsOptional()
  @ValidateNested()
  @Type(() => InitialStockDto)
  initial_stock?: InitialStockDto;
}
