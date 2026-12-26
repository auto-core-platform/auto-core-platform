import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CostBearer } from '@prisma/client';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';

/** AUT-640: payer of WARRANTY/GOODWILL lines, optionally per vehicle make (brand). */
export const PAYER_COST_BEARERS = [
  CostBearer.WARRANTY,
  CostBearer.GOODWILL,
] as const;

export class UpsertCostBearerPayerDto {
  @ApiProperty({ enum: PAYER_COST_BEARERS })
  @IsEnum(PAYER_COST_BEARERS)
  cost_bearer!: (typeof PAYER_COST_BEARERS)[number];

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Vehicle make (brand). Omitted = default payer for all makes.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  brand_id?: number | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Company (legal entity). Omitted = every company.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  legal_entity_id?: string | null;

  @ApiProperty({ description: 'Customer record of the importer/manufacturer.' })
  @IsUUID()
  payer_customer_id!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Labor price group (e.g. warranty rate) applied to the lines.',
  })
  @IsOptional()
  @IsUUID()
  labor_price_group_id?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Parts price group applied to the lines; omitted keeps the stored one.',
  })
  @IsOptional()
  @IsUUID()
  parts_price_group_id?: string | null;
}

export class CostBearerPayerResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: PAYER_COST_BEARERS })
  cost_bearer!: CostBearer;

  @ApiProperty({ type: Number, nullable: true })
  brand_id!: number | null;

  @ApiProperty({ type: String, nullable: true })
  legal_entity_id!: string | null;

  @ApiProperty()
  payer_customer_id!: string;

  @ApiProperty({ type: String, nullable: true })
  payer_name!: string | null;

  @ApiProperty({ type: String, nullable: true })
  labor_price_group_id!: string | null;

  @ApiProperty({ type: String, nullable: true })
  parts_price_group_id!: string | null;
}
