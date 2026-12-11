import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';
import { trimSku } from '../catalog-item-sku.js';
import { TrimText } from '../../common/validation/trimmed-text.js';

import { INVENTORY_UNITS } from '../inventory-unit.js';

export class UpdateInventoryItemDto {
  @ApiProperty()
  @Transform(({ value }: { value: unknown }) => trimSku(value))
  @IsString()
  @IsNotEmpty()
  sku!: string;

  @ApiProperty()
  @TrimText()
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty()
  @IsNumber()
  @Min(0)
  cost_price!: number;

  @ApiProperty()
  @IsNumber()
  @Min(0)
  retail_price!: number;

  @ApiPropertyOptional({
    enum: INVENTORY_UNITS,
    description: 'Unit of measure; omitted keeps the current unit.',
  })
  @IsString()
  @IsOptional()
  unit?: string;

  @ApiPropertyOptional({ type: 'integer' })
  @IsInt()
  @IsOptional()
  brandId?: number;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description:
      'Revenue group of the tenant; omitted keeps the current group, null clears it.',
  })
  @IsInt()
  @Min(1)
  @IsOptional()
  revenue_group_id?: number | null;
}
