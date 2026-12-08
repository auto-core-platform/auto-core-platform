import {
  IsString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  Min,
  IsInt,
} from 'class-validator';
import { TrimText } from '../../common/validation/trimmed-text.js';

export class CreateInventoryItemDto {
  @TrimText()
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
}
