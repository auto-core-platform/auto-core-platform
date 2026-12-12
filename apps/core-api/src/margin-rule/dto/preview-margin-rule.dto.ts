import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNumber, IsOptional, Max, Min } from 'class-validator';

export class PreviewMarginRuleDto {
  @ApiProperty({ description: 'Sample cost price (EK)', example: 12.35 })
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.01)
  @Max(99999999.99)
  cost!: number;

  @ApiPropertyOptional({
    description: 'Sample supplier RRP (UVP)',
    type: Number,
    example: 24.9,
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(99999999.99)
  rrp?: number;

  @ApiPropertyOptional({ description: 'Sample brand ID', type: Number })
  @IsOptional()
  @IsInt()
  brand_id?: number;

  @ApiPropertyOptional({ description: 'Sample revenue group ID', type: Number })
  @IsOptional()
  @IsInt()
  revenue_group_id?: number;
}
