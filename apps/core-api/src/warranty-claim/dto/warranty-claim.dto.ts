import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  CostBearer,
  WarrantyClaimStatus,
  WarrantyClaimType,
  WorkshopLineItemType,
  InvoiceStatus,
} from '@prisma/client';
import {
  WARRANTY_CLAIM_MAX_AMOUNT_EUR,
  WARRANTY_CLAIM_MAX_LINES,
  WARRANTY_CLAIM_MAX_TEXT_LENGTH,
} from '../warranty-claim.rules.js';

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Accepts `?status=A&status=B` as well as `?status=A,B`. Anything that is not a string is dropped. */
export function parseStatusFilter(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  const parts: unknown[] = Array.isArray(value) ? value : [value];
  return parts
    .filter((part): part is string => typeof part === 'string')
    .flatMap((part) => part.split(','))
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

/** AUT-4234: the type the new draft is filed as. */
export class RefileWarrantyClaimDto {
  @ApiProperty({ enum: WarrantyClaimType })
  @IsEnum(WarrantyClaimType)
  type!: WarrantyClaimType;
}

export class CreateWarrantyClaimDto {
  @ApiProperty({ enum: WarrantyClaimType })
  @IsEnum(WarrantyClaimType)
  type!: WarrantyClaimType;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: WARRANTY_CLAIM_MAX_TEXT_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MaxLength(WARRANTY_CLAIM_MAX_TEXT_LENGTH)
  complaint?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: WARRANTY_CLAIM_MAX_TEXT_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MaxLength(WARRANTY_CLAIM_MAX_TEXT_LENGTH)
  causeCorrection?: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Claimed amount in EUR, net of VAT.',
    minimum: 0,
    maximum: WARRANTY_CLAIM_MAX_AMOUNT_EUR,
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0)
  @Max(WARRANTY_CLAIM_MAX_AMOUNT_EUR)
  claimedAmountNet?: number | null;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Labor and part lines of this workshop order that the claim covers.',
  })
  // Not @IsOptional(): that would let null through, and null would clear every line.
  @ValidateIf((_dto, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(WARRANTY_CLAIM_MAX_LINES)
  @IsUUID('all', { each: true })
  lineItemIds?: string[];
}

/** The editable values of a claim. An explicit null clears a field. */
export class WarrantyClaimValuesDto {
  @ApiPropertyOptional({ enum: WarrantyClaimType })
  @IsOptional()
  @IsEnum(WarrantyClaimType)
  type?: WarrantyClaimType;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: WARRANTY_CLAIM_MAX_TEXT_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MaxLength(WARRANTY_CLAIM_MAX_TEXT_LENGTH)
  complaint?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: WARRANTY_CLAIM_MAX_TEXT_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MaxLength(WARRANTY_CLAIM_MAX_TEXT_LENGTH)
  causeCorrection?: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Claimed amount in EUR, net of VAT.',
    minimum: 0,
    maximum: WARRANTY_CLAIM_MAX_AMOUNT_EUR,
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0)
  @Max(WARRANTY_CLAIM_MAX_AMOUNT_EUR)
  claimedAmountNet?: number | null;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Labor and part lines of this workshop order that the claim covers. Replaces the current set.',
  })
  // Not @IsOptional(): that would let null through, and null would clear every line.
  @ValidateIf((_dto, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(WARRANTY_CLAIM_MAX_LINES)
  @IsUUID('all', { each: true })
  lineItemIds?: string[];

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'string' },
    description:
      "Values of the brand's claim fields. Replaces the stored values.",
  })
  @ValidateIf((_dto, value: unknown) => value !== undefined)
  @IsObject()
  data?: Record<string, string>;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'The part line of this claim that caused the damage. One only.',
  })
  @IsOptional()
  @IsUUID('all')
  causingPartLineItemId?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'The main labour line of this damage case.',
  })
  @IsOptional()
  @IsUUID('all')
  mainLabourLineItemId?: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Amount the manufacturer approved, EUR net.',
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0)
  @Max(WARRANTY_CLAIM_MAX_AMOUNT_EUR)
  approvedAmountNet?: number | null;

  @ApiPropertyOptional({
    enum: ['CUSTOMER', 'GOODWILL', 'INTERNAL'],
    nullable: true,
    description:
      'Who bears the difference when less than claimed is approved. Dropped without a difference.',
  })
  @IsOptional()
  @IsIn(['CUSTOMER', 'GOODWILL', 'INTERNAL'])
  differenceBearer?: CostBearer | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 120,
    description: 'Claim reference at the OEM, typed in by the advisor.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  externalReference?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Decision day of the OEM, as YYYY-MM-DD.',
    example: '2026-10-10',
  })
  @IsOptional()
  @Matches(DAY_PATTERN)
  decisionDate?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  decisionNote?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Day the claim has to be submitted by, as YYYY-MM-DD.',
    example: '2026-10-10',
  })
  @IsOptional()
  @Matches(DAY_PATTERN)
  submitByDate?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Day to follow up with the manufacturer, as YYYY-MM-DD.',
    example: '2026-10-20',
  })
  @IsOptional()
  @Matches(DAY_PATTERN)
  followUpDate?: string | null;
}

/** The state an edit started from: the values it changes, and the status it was made under. */
export class WarrantyClaimBaseDto extends WarrantyClaimValuesDto {
  @ApiPropertyOptional({ enum: WarrantyClaimStatus })
  @IsOptional()
  @IsEnum(WarrantyClaimStatus)
  status?: WarrantyClaimStatus;
}

/**
 * Every field is optional. Content fields are accepted only while the claim is DRAFT; that rule
 * lives in the service, which can see the stored status.
 */
export class UpdateWarrantyClaimDto extends WarrantyClaimValuesDto {
  @ApiPropertyOptional({ enum: WarrantyClaimStatus })
  @IsOptional()
  @IsEnum(WarrantyClaimStatus)
  status?: WarrantyClaimStatus;

  @ApiPropertyOptional({
    type: () => WarrantyClaimBaseDto,
    description:
      'The state the edit started from (AUT-4236). When the stored status, or a stored value, differs from both this and the new one, nothing is saved: 409 WARRANTY_CLAIM_STALE. A status change also compares the values sent only here. Omit to overwrite.',
  })
  @ValidateIf((_dto, value: unknown) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => WarrantyClaimBaseDto)
  base?: WarrantyClaimBaseDto;
}

export class ListWarrantyClaimsQueryDto {
  @ApiPropertyOptional({
    enum: WarrantyClaimStatus,
    isArray: true,
    description:
      'Only claims in these statuses. Repeat the parameter or pass a comma-separated list.',
  })
  @IsOptional()
  @Transform(({ value }) => parseStatusFilter(value))
  @IsArray()
  @IsEnum(WarrantyClaimStatus, { each: true })
  status?: WarrantyClaimStatus[];
}

export class WarrantyClaimLineResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() workshopTaskLineItemId!: string;
  @ApiProperty({ enum: WorkshopLineItemType }) lineType!: WorkshopLineItemType;
  @ApiProperty() itemNo!: string;
  @ApiProperty() description!: string;
  @ApiProperty({ example: '1.000' }) quantity!: string;
  @ApiProperty({ example: '89.90', description: 'EUR, net' })
  unitPrice!: string;
  @ApiProperty({ example: '89.90', description: 'EUR, net' })
  netAmount!: string;
}

export class WarrantyClaimInvoiceResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty({
    description: 'Invoice number, or the draft number until it is issued',
  })
  number!: string;
  @ApiProperty({ enum: InvoiceStatus, enumName: 'InvoiceStatus' })
  status!: InvoiceStatus;
}

export class WarrantyClaimResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() workshopOrderId!: string;
  @ApiProperty({ enum: WarrantyClaimType }) type!: WarrantyClaimType;
  @ApiProperty({ enum: WarrantyClaimStatus }) status!: WarrantyClaimStatus;
  @ApiProperty({ nullable: true, type: String }) complaint!: string | null;
  @ApiProperty({ nullable: true, type: String }) causeCorrection!:
    string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    example: '1250.00',
    description: 'EUR, net',
  })
  claimedAmountNet!: string | null;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
  })
  data!: Record<string, string>;
  @ApiProperty({ nullable: true, type: String }) causingPartLineItemId!:
    string | null;
  @ApiProperty({ nullable: true, type: String }) mainLabourLineItemId!:
    string | null;
  @ApiProperty({ nullable: true, type: String, description: 'EUR, net' })
  approvedAmountNet!: string | null;
  @ApiProperty({
    nullable: true,
    enum: ['CUSTOMER', 'GOODWILL', 'INTERNAL'],
    description: 'Who bears the part the manufacturer does not pay',
  })
  differenceBearer!: CostBearer | null;
  @ApiProperty({
    example: '1250.00',
    description: 'EUR, net; sum of the affected lines',
  })
  linesNetAmount!: string;
  @ApiProperty({ nullable: true, type: String }) externalReference!:
    string | null;
  @ApiProperty({ nullable: true, type: String, example: '2026-10-10' })
  decisionDate!: string | null;
  @ApiProperty({ nullable: true, type: String }) decisionNote!: string | null;
  @ApiProperty({ nullable: true, type: String, example: '2026-10-10' })
  submitByDate!: string | null;
  @ApiProperty({ nullable: true, type: String, example: '2026-10-20' })
  followUpDate!: string | null;
  @ApiProperty({
    nullable: true,
    enum: ['APPROVED', 'REJECTED'],
    description: 'The OEM decision; stays set after the claim is closed',
  })
  decisionOutcome!: WarrantyClaimStatus | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  submittedAt!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  closedAt!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Set when archived PDF generation failed',
  })
  pdfGenerationError!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'AUT-4234: the rejected claim this one files again',
  })
  refiledFromClaimId!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
  @ApiProperty({ type: [WarrantyClaimLineResponseDto] })
  lines!: WarrantyClaimLineResponseDto[];
  @ApiProperty({
    type: [WarrantyClaimInvoiceResponseDto],
    required: false,
    description: 'AUT-4228: invoices whose lines carry this claim',
  })
  invoices?: WarrantyClaimInvoiceResponseDto[];
}

export class WarrantyClaimListResponseDto {
  @ApiProperty({ type: [WarrantyClaimResponseDto] })
  data!: WarrantyClaimResponseDto[];
  @ApiProperty({ type: 'object', properties: { total: { type: 'number' } } })
  meta!: { total: number };
}
