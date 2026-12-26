import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  WarrantyApprovalStatus,
  WarrantyClaimType,
  WorkshopLineItemType,
} from '@prisma/client';
import {
  WARRANTY_CLAIM_MAX_AMOUNT_EUR,
  WARRANTY_CLAIM_MAX_LINES,
  WARRANTY_CLAIM_MAX_TEXT_LENGTH,
} from '../warranty-claim.rules.js';
import type { WarrantyApprovalHint } from '../warranty-approval.rules.js';

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ANSWER_STATUSES = [
  WarrantyApprovalStatus.APPROVED,
  WarrantyApprovalStatus.APPROVED_IN_PART,
  WarrantyApprovalStatus.REFUSED,
] as const;
const HINTS: WarrantyApprovalHint[] = [
  'AWAITING_ANSWER',
  'WORK_STARTED_WITHOUT_ANSWER',
  'ENDS_SOON',
  'EXPIRED',
  'OVER_MAXIMUM',
];
const MONEY = { allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 };

export class CreateWarrantyApprovalDto {
  @ApiProperty({ enum: WarrantyClaimType })
  @IsEnum(WarrantyClaimType)
  type!: WarrantyClaimType;

  @ApiProperty({ maxLength: WARRANTY_CLAIM_MAX_TEXT_LENGTH })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : (value as unknown),
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(WARRANTY_CLAIM_MAX_TEXT_LENGTH)
  reason!: string;

  @ApiProperty({
    type: [String],
    description: 'Planned labor and part lines of this workshop order.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(WARRANTY_CLAIM_MAX_LINES)
  @IsUUID('all', { each: true })
  lineItemIds!: string[];

  @ApiPropertyOptional({
    type: Number,
    description: 'EUR, net; defaults to the sum of the planned lines.',
  })
  @IsOptional()
  @IsNumber(MONEY)
  @Min(0)
  @Max(WARRANTY_CLAIM_MAX_AMOUNT_EUR)
  plannedAmountNet?: number;

  @ApiPropertyOptional({
    description: 'Day asked, YYYY-MM-DD; defaults to today.',
  })
  @IsOptional()
  @Matches(DAY_PATTERN)
  askedOn?: string;

  @ApiPropertyOptional({
    description: 'The earlier request this one asks a higher amount for.',
  })
  @IsOptional()
  @IsUUID('all')
  previousRequestId?: string;
}

export class AnswerWarrantyApprovalDto {
  @ApiProperty({ enum: ANSWER_STATUSES })
  @IsIn(ANSWER_STATUSES)
  status!: (typeof ANSWER_STATUSES)[number];

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  approvalNumber?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '2027-01-31',
  })
  @IsOptional()
  @Matches(DAY_PATTERN)
  validUntil?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsNumber(MONEY)
  @Min(0)
  @Max(100)
  partsSharePct?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsNumber(MONEY)
  @Min(0)
  @Max(100)
  laborSharePct?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Highest work amount in EUR, net, the approval covers.',
  })
  @IsOptional()
  @IsNumber(MONEY)
  @Min(0.01)
  @Max(WARRANTY_CLAIM_MAX_AMOUNT_EUR)
  maxAmountNet?: number | null;
}

export class ApplyWarrantyApprovalDto {
  @ApiProperty({
    enum: ['CUSTOMER', 'DEALER'],
    description:
      'Who pays what the manufacturer does not. DEALER only after a refusal.',
  })
  @IsIn(['CUSTOMER', 'DEALER'])
  restPayer!: 'CUSTOMER' | 'DEALER';
}

export class WarrantyApprovalLineResponseDto {
  @ApiProperty() lineItemId!: string;
  @ApiProperty() taskId!: string;
  @ApiProperty({ enum: WorkshopLineItemType }) type!: WorkshopLineItemType;
  @ApiProperty() itemNo!: string;
  @ApiProperty() description!: string;
  @ApiProperty({ example: '89.90', description: 'EUR, net, when asked' })
  netAmount!: string;
}

export class WarrantyApprovalProposalDto {
  @ApiProperty({ description: 'EUR, net; current lines of the repair tasks' })
  workNet!: string;
  @ApiProperty() manufacturerNet!: string;
  @ApiProperty() manufacturerPartsNet!: string;
  @ApiProperty() manufacturerLaborNet!: string;
  @ApiProperty({ description: 'What the customer or the dealer pays' })
  restNet!: string;
  @ApiProperty() overMaximumNet!: string;
}

export class WarrantyApprovalResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() workshopOrderId!: string;
  @ApiProperty({ enum: WarrantyClaimType }) type!: WarrantyClaimType;
  @ApiProperty({ enum: WarrantyApprovalStatus })
  status!: WarrantyApprovalStatus;
  @ApiProperty() reason!: string;
  @ApiProperty({ type: [WarrantyApprovalLineResponseDto] })
  plannedLines!: WarrantyApprovalLineResponseDto[];
  @ApiProperty() plannedAmountNet!: string;
  @ApiProperty({ example: '2026-12-26' }) askedOn!: string;
  @ApiProperty({ nullable: true, type: String }) approvalNumber!: string | null;
  @ApiProperty({ nullable: true, type: String }) validUntil!: string | null;
  @ApiProperty({ nullable: true, type: String }) partsSharePct!: string | null;
  @ApiProperty({ nullable: true, type: String }) laborSharePct!: string | null;
  @ApiProperty({ nullable: true, type: String }) maxAmountNet!: string | null;
  @ApiProperty({ nullable: true, type: String }) previousRequestId!:
    string | null;
  @ApiProperty({ nullable: true, type: String }) claimId!: string | null;
  @ApiProperty({ description: 'A later, approved request replaces this one' })
  superseded!: boolean;
  @ApiProperty({
    type: [String],
    description:
      'Order lines the request covers now: the planned ones and those added to their tasks later',
  })
  coveredLineIds!: string[];
  @ApiProperty({ enum: HINTS, isArray: true })
  hints!: WarrantyApprovalHint[];
  @ApiProperty({ nullable: true, type: WarrantyApprovalProposalDto })
  proposal!: WarrantyApprovalProposalDto | null;
}

export class WarrantyApprovalListResponseDto {
  @ApiProperty({ type: [WarrantyApprovalResponseDto] })
  data!: WarrantyApprovalResponseDto[];
}
