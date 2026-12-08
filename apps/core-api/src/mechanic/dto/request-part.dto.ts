import { ApiProperty } from '@nestjs/swagger';
import { WorkshopPartLineExecutionStatus } from '@prisma/client';
import { MAX_PART_REQUEST_QTY } from '../part-request-quantity.js';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export const REQUEST_PART_ITEM_NO_MAX_LENGTH = 100;
export const REQUEST_PART_DESCRIPTION_MAX_LENGTH = 500;

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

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
      'SKU / part number; optional, trimmed. Parts staff resolve it when the mechanic does not know it.',
    maxLength: REQUEST_PART_ITEM_NO_MAX_LENGTH,
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(REQUEST_PART_ITEM_NO_MAX_LENGTH)
  itemNo?: string;

  @ApiProperty({
    description: 'Part description; trimmed, must not be blank',
    maxLength: REQUEST_PART_DESCRIPTION_MAX_LENGTH,
  })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'description must not be blank' })
  @MaxLength(REQUEST_PART_DESCRIPTION_MAX_LENGTH)
  description!: string;

  @ApiProperty({
    description: 'Quantity requested (max 3 decimal places)',
    minimum: 0.01,
    maximum: MAX_PART_REQUEST_QTY,
  })
  @IsNumber({ maxDecimalPlaces: 3 })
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
