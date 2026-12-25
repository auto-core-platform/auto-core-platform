import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CostBearer, PriceSource } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class ResolvePartsPricesDto {
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  customer_id?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Bill-to customer of the document; decides before customer_id.',
  })
  @IsOptional()
  @IsUUID()
  bill_to_customer_id?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Needed for the payer of warranty and internal lines.',
  })
  @IsOptional()
  @IsUUID()
  vehicle_id?: string | null;

  @ApiPropertyOptional({
    enum: CostBearer,
    enumName: 'CostBearer',
    nullable: true,
  })
  @IsOptional()
  @IsEnum(CostBearer)
  cost_bearer?: CostBearer | null;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID(undefined, { each: true })
  part_ids!: string[];
}

export class ResolvedPartsPriceDto {
  @ApiProperty()
  catalog_item_id!: string;

  @ApiProperty({ description: 'Unit price before the line discount.' })
  unit_price!: string;

  @ApiProperty({ description: 'Line discount in percent; 0 = none.' })
  discount_percent!: string;

  @ApiProperty({ enum: PriceSource, enumName: 'PriceSource' })
  price_source!: PriceSource;

  @ApiProperty({ type: String, nullable: true })
  price_group_code!: string | null;

  @ApiProperty({ type: String, nullable: true })
  price_rule_id!: string | null;

  @ApiProperty({ type: String, nullable: true })
  rule_name!: string | null;

  @ApiProperty({ description: 'Net price per piece is below the part cost.' })
  below_cost!: boolean;

  @ApiProperty({ description: 'The part has no price at all.' })
  no_price!: boolean;
}

export class ResolvePartsPricesResponseDto {
  @ApiProperty({ type: [ResolvedPartsPriceDto] })
  items!: ResolvedPartsPriceDto[];
}

export class SkippedRuleDto {
  @ApiProperty()
  rule_name!: string;

  @ApiProperty({ enum: ['NO_COST', 'NO_LIST_PRICE', 'NO_SALES_PRICE'] })
  reason!: 'NO_COST' | 'NO_LIST_PRICE' | 'NO_SALES_PRICE';
}

export class PreviewPartsPriceDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  group_id!: string;

  @ApiProperty({ description: 'Article number (SKU) of the part to test.' })
  @IsString()
  @MaxLength(100)
  sku!: string;

  @ApiPropertyOptional({ description: 'Day to test, YYYY-MM-DD.' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  day?: string;
}

export class PreviewPartsPriceResponseDto extends ResolvedPartsPriceDto {
  @ApiProperty({ type: [SkippedRuleDto] })
  skipped!: SkippedRuleDto[];
}
