import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PartCancellationChannel, PartCancellationWish } from '@prisma/client';
import {
  IsBoolean,
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { DISPLAY_LANGUAGES } from '../../common/i18n/display-language.js';
import type { DisplayLanguage } from '../../common/i18n/display-language.js';

export const PART_CANCELLATION_STATES = [
  'OPEN',
  'REQUESTED',
  'ARRIVED',
  'CONFIRMED',
  'REFUSED',
  'KEEP_STOCK',
  'RETURN_AFTER_ARRIVAL',
  'REASSIGNED',
] as const;
export type PartCancellationState = (typeof PART_CANCELLATION_STATES)[number];

export const PART_CANCELLATION_DECISIONS = [
  'KEEP_STOCK',
  'RETURN_AFTER_ARRIVAL',
  'REASSIGN',
  'ACKNOWLEDGE',
] as const;
export type PartCancellationDecision =
  (typeof PART_CANCELLATION_DECISIONS)[number];

const MAX_COST = 99_999_999.99;

class CancellationCostDto {
  @ApiPropertyOptional({ description: 'A note only, never charged.' })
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

export class RequestPartCancellationDto extends CancellationCostDto {
  @ApiProperty({ enum: PartCancellationChannel })
  @IsEnum(PartCancellationChannel)
  channel!: PartCancellationChannel;

  @ApiPropertyOptional({ description: 'Why the line is cancelled.' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({ description: 'Who was called (channel PHONE).' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  contactName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  recipientEmail?: string;

  @ApiPropertyOptional({ enum: DISPLAY_LANGUAGES })
  @IsOptional()
  @IsIn(DISPLAY_LANGUAGES)
  language?: DisplayLanguage;
}

export class AnswerPartCancellationDto extends CancellationCostDto {
  @ApiProperty({ enum: ['CONFIRMED', 'REFUSED'] })
  @IsIn(['CONFIRMED', 'REFUSED'])
  answer!: 'CONFIRMED' | 'REFUSED';

  @ApiPropertyOptional({
    description:
      'Opens the complaint for cancelled goods that are billed but not delivered (AUT-4594).',
  })
  @IsOptional()
  @IsBoolean()
  complaintForBilledGoods?: boolean;
}

export class DecidePartCancellationDto {
  @ApiProperty({ enum: PART_CANCELLATION_DECISIONS })
  @IsIn(PART_CANCELLATION_DECISIONS)
  decision!: PartCancellationDecision;

  @ApiPropertyOptional({ description: 'The waiting job (REASSIGN).' })
  @IsOptional()
  @IsUUID()
  workshopTaskLineItemId?: string;
}

export class PartCancellationWishDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID(undefined, { each: true })
  purchaseOrderItemIds!: string[];

  @ApiProperty({ enum: PartCancellationWish })
  @IsEnum(PartCancellationWish)
  wish!: PartCancellationWish;
}

export class OnOrderPartDto {
  @ApiProperty() purchaseOrderItemId!: string;
  @ApiProperty({ type: String, nullable: true })
  workshopLineItemId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  salesOrderItemId!: string | null;
  @ApiProperty() partName!: string;
  @ApiProperty() sku!: string;
  @ApiProperty() vendorName!: string;
  @ApiProperty({ enum: ['DRAFT', 'ORDERED', 'PARTIAL'] })
  state!: 'DRAFT' | 'ORDERED' | 'PARTIAL';
  @ApiProperty({ type: String, nullable: true, format: 'date' })
  expectedDate!: string | null;
  @ApiProperty() quantity!: string;
  @ApiProperty() unit!: string;
}

export class PartCancellationOriginDto {
  @ApiProperty({ enum: ['WORKSHOP', 'COUNTER'] })
  type!: 'WORKSHOP' | 'COUNTER';
  @ApiProperty() id!: string;
  @ApiProperty() number!: string;
}

export class PartCancellationDto {
  @ApiProperty() purchaseOrderItemId!: string;
  @ApiProperty() purchaseOrderId!: string;
  @ApiProperty() purchaseOrderNumber!: string;
  @ApiProperty() vendorName!: string;
  @ApiProperty() sku!: string;
  @ApiProperty() partName!: string;
  @ApiProperty({ description: 'Open quantity: ordered and not received.' })
  quantity!: string;
  @ApiProperty() unit!: string;
  @ApiProperty({ enum: PART_CANCELLATION_STATES })
  state!: PartCancellationState;
  @ApiProperty({ description: 'False for a draft that was never sent.' })
  sent!: boolean;
  @ApiProperty({
    description: 'The job or customer order no longer needs the part.',
  })
  abandoned!: boolean;
  @ApiProperty({ type: PartCancellationOriginDto, nullable: true })
  origin!: PartCancellationOriginDto | null;
  @ApiProperty({ type: String, enum: PartCancellationWish, nullable: true })
  wish!: PartCancellationWish | null;
  @ApiProperty({ type: String, nullable: true, format: 'date' })
  expectedDate!: string | null;
  @ApiProperty({ type: String, enum: PartCancellationChannel, nullable: true })
  channel!: PartCancellationChannel | null;
  @ApiProperty({ type: String, nullable: true })
  contactName!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  requestedAt!: Date | null;
  @ApiProperty({ type: String, nullable: true })
  costAmount!: string | null;
  @ApiProperty({ type: String, nullable: true })
  costNote!: string | null;
  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;
}

export class WaitingJobDto {
  @ApiProperty() workshopTaskLineItemId!: string;
  @ApiProperty() orderNumber!: string;
}

export class PartCancellationRequestDraftDto {
  @ApiProperty({ enum: PartCancellationChannel })
  channel!: PartCancellationChannel;
  @ApiProperty({ type: String, nullable: true })
  recipientEmail!: string | null;
  @ApiProperty({ description: 'Text to copy into the portal.' })
  text!: string;
  @ApiProperty({ type: [WaitingJobDto] })
  waitingJobs!: WaitingJobDto[];
}
