import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PartCancelMethod, PartCancelWish } from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const PART_CANCEL_DECISIONS = [
  'CANCEL',
  'KEEP_STOCK',
  'RETURN',
  'REASSIGN',
] as const;
export type PartCancelDecision = (typeof PART_CANCEL_DECISIONS)[number];

export const PART_CANCEL_ANSWERS = ['CONFIRMED', 'REJECTED'] as const;
export type PartCancelAnswer = (typeof PART_CANCEL_ANSWERS)[number];

const MAX_LINES = 100;
const MAX_COST = 99_999_999.99;

export class PartCancellationLinesDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_LINES)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  purchaseOrderItemIds!: string[];
}

export class PartCancellationWishDto extends PartCancellationLinesDto {
  @ApiProperty({ enum: PartCancelWish })
  @IsEnum(PartCancelWish)
  wish!: PartCancelWish;
}

export class PartCancellationRequestDto extends PartCancellationLinesDto {
  @ApiProperty({ enum: PartCancelMethod })
  @IsEnum(PartCancelMethod)
  method!: PartCancelMethod;

  @ApiPropertyOptional({ description: 'PHONE: who was called.' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  contactName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(254)
  recipientEmail?: string;

  @ApiPropertyOptional({ enum: ['de', 'en'] })
  @IsOptional()
  @IsIn(['de', 'en'])
  language?: 'de' | 'en';
}

export class PartCancellationPreviewDto extends PartCancellationLinesDto {
  @ApiPropertyOptional({ enum: ['de', 'en'] })
  @IsOptional()
  @IsIn(['de', 'en'])
  language?: 'de' | 'en';
}

export class PartCancellationDecisionDto {
  @ApiProperty({ enum: PART_CANCEL_DECISIONS })
  @IsIn([...PART_CANCEL_DECISIONS])
  decision!: PartCancelDecision;

  @ApiPropertyOptional({ description: 'REASSIGN: the waiting job line.' })
  @IsOptional()
  @IsUUID()
  workshopTaskLineItemId?: string;
}

export class PartCancellationAnswerDto {
  @ApiProperty({ enum: PART_CANCEL_ANSWERS })
  @IsIn([...PART_CANCEL_ANSWERS])
  answer!: PartCancelAnswer;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_COST)
  costAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  costNote?: string;
}

export class PartCancellationEntryDto {
  @ApiProperty({ type: String, nullable: true })
  purchaseOrderItemId!: string | null;
  @ApiProperty() purchaseOrderId!: string;
  @ApiProperty() purchaseOrderNumber!: string;
  @ApiProperty() supplierName!: string;
  @ApiProperty() partLabel!: string;
  @ApiProperty() quantity!: string;
  @ApiProperty() unit!: string;
  @ApiProperty({ type: String, nullable: true })
  catalogItemId!: string | null;
  @ApiProperty() orderSent!: boolean;
  @ApiProperty({ type: String, nullable: true })
  expectedDate!: string | null;
  @ApiProperty({ type: String, nullable: true, enum: ['WORKSHOP', 'SALES'] })
  sourceType!: 'WORKSHOP' | 'SALES' | null;
  @ApiProperty({ type: String, nullable: true })
  sourceId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  sourceNumber!: string | null;
  @ApiProperty({ type: String, nullable: true, enum: PartCancelWish })
  wish!: PartCancelWish | null;
  @ApiProperty({
    type: String,
    enum: [
      'OPEN',
      'REQUESTED',
      'ARRIVED',
      'REJECTED',
      'RETURN',
      'CONFIRMED',
      'NONE',
    ],
  })
  state!:
    | 'OPEN'
    | 'REQUESTED'
    | 'ARRIVED'
    | 'REJECTED'
    | 'RETURN'
    | 'CONFIRMED'
    | 'NONE';
  @ApiProperty({ type: String, nullable: true, enum: PartCancelMethod })
  method!: PartCancelMethod | null;
  @ApiProperty({ type: String, nullable: true })
  contactName!: string | null;
  @ApiProperty({ type: String, nullable: true })
  costAmount!: string | null;
  @ApiProperty({ type: String, nullable: true })
  costNote!: string | null;
}

export class OnOrderPartDto {
  @ApiProperty() purchaseOrderItemId!: string;
  @ApiProperty({ description: 'The job line or customer order line.' })
  lineId!: string;
  @ApiProperty() partLabel!: string;
  @ApiProperty() supplierName!: string;
  @ApiProperty({ enum: ['DRAFT', 'ORDERED', 'PARTIAL'] })
  state!: 'DRAFT' | 'ORDERED' | 'PARTIAL';
  @ApiProperty({ type: String, nullable: true })
  expectedDate!: string | null;
  @ApiProperty() quantity!: string;
  @ApiProperty() unit!: string;
}

export class PartCancellationPreviewResponseDto {
  @ApiProperty({ enum: PartCancelMethod })
  suggestedMethod!: PartCancelMethod;
  @ApiProperty({ type: String, nullable: true })
  recipientEmail!: string | null;
  @ApiProperty({ type: String, nullable: true })
  phone!: string | null;
  @ApiProperty() text!: string;
}
