import { ApiProperty } from '@nestjs/swagger';
import { WorkshopPartLineExecutionStatus } from '@prisma/client';
import { IsNumber, IsOptional, IsString, Min } from 'class-validator';

/**
 * Payload for the parts requisition endpoint.
 *
 * The mechanic may only specify shop-floor context (SKU, description, qty).
 * Cost/price fields are intentionally excluded — mechanics must not see or
 * set financial data (ADR-0014 §8.2, §6.3).
 *
 * A new free-text `WorkshopTaskLineItem` of type PART is created without pick workflow.
 * Stock is NOT deducted (ADR-0014 §6.1).
 */
export class RequestPartDto {
  @ApiProperty({
    required: false,
    description:
      'SKU / part number. Optional: parts staff resolve the part number when the mechanic does not know it.',
  })
  @IsOptional()
  @IsString()
  itemNo?: string;

  @ApiProperty({ description: 'Part description' })
  @IsString()
  description!: string;

  @ApiProperty({ description: 'Quantity requested', minimum: 0.01 })
  @IsNumber()
  @Min(0.01)
  qty!: number;
}

export class RequestPartResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  itemNo!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  qty!: number;

  @ApiProperty({ enum: WorkshopPartLineExecutionStatus, nullable: true })
  partExecutionStatus!: WorkshopPartLineExecutionStatus | null;
}

export class MechanicPartSuggestionDto {
  @ApiProperty({ description: 'SKU / part number of the catalog article' })
  sku!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  ean!: string | null;

  @ApiProperty({
    description:
      'True when the active site has available stock (no prices or quantities exposed)',
  })
  inStock!: boolean;
}

export class MechanicPartSuggestionListDto {
  @ApiProperty({ type: [MechanicPartSuggestionDto] })
  data!: MechanicPartSuggestionDto[];
}
