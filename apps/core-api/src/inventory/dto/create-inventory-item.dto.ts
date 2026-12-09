import { ApiPropertyOptional } from '@nestjs/swagger';
import { INVENTORY_UNITS } from '../inventory-unit.js';
import { Transform } from 'class-transformer';
import {
  IsString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  Min,
  IsInt,
} from 'class-validator';
import { trimSku } from '../catalog-item-sku.js';
import { TrimText } from '../../common/validation/trimmed-text.js';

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

  @ApiPropertyOptional({
    enum: INVENTORY_UNITS,
    default: 'pcs',
    description: 'Unit of measure; defaults to pcs.',
  })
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
