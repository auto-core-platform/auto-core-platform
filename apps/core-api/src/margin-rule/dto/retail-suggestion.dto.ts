import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsNumber, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class RetailSuggestionQueryDto {
  @ApiProperty({ description: 'Purchase (cost) price', example: 8.4 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(1_000_000)
  cost_price!: number;

  @ApiPropertyOptional({ type: Number, example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  brand_id?: number;

  @ApiPropertyOptional({ type: Number, example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  revenue_group_id?: number;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Existing item: brand and revenue group are taken from it, like in the price list import',
  })
  @IsOptional()
  @IsUUID()
  item_id?: string;
}

export class RetailSuggestionResponseDto {
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Retail price from the matching rule; null when none applies',
    example: 13.9,
  })
  retail_price!: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Name of the matching margin rule',
    example: 'Kleinteile',
  })
  rule_name!: string | null;
}
