import { AllowPastStartField } from './allow-past-start.decorator.js';
import { BringTimeFieldsDto } from './bring-time.fields.js';
import { KEY_TAG_MAX_LENGTH } from '../workshop-key-tag.js';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { WorkshopApproverKind, WorkshopOrderPriority } from '@prisma/client';
import { CreditLimitReasonField } from './workshop-credit-limit.dto.js';

/** The stored texts have no own limit; this is about what the JSON body limit lets through. */
const EXPECTED_TEXT_MAX_LENGTH = 100_000;
const WORKSHOP_NOTE_MAX_LENGTH = 2000;

export class UpdateWorkshopOrderDto extends BringTimeFieldsDto {
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  reportedIssue?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'AUT-4030: corrects the customer; refused once signed, sent or invoiced.',
  })
  @ValidateIf((_dto, value: unknown) => value !== undefined)
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'AUT-4030: corrects the vehicle; refused once signed, sent or invoiced.',
  })
  @ValidateIf((_dto, value: unknown) => value !== undefined)
  @IsUUID()
  vehicleId?: string;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description: 'Open orders of the new vehicle the user was warned about.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  confirmedOpenOrderIds?: string[];

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  notes?: string;

  @ApiPropertyOptional({
    maxLength: WORKSHOP_NOTE_MAX_LENGTH,
    description: 'Note to the workshop; the mechanic sees it (AUT-3207).',
  })
  @IsString()
  @MaxLength(WORKSHOP_NOTE_MAX_LENGTH)
  @IsOptional()
  workshopNote?: string;

  @ApiPropertyOptional({
    enum: WorkshopOrderPriority,
    enumName: 'WorkshopOrderPriority',
    nullable: true,
    description: 'Order priority; null clears it (no badge).',
  })
  @IsEnum(WorkshopOrderPriority)
  @IsOptional()
  priority?: WorkshopOrderPriority | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      'Pickup time promised to the customer (ISO 8601); null clears it.',
  })
  @IsISO8601()
  @IsOptional()
  pickupPromisedAt?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    maxLength: 40,
    description: 'Callback number for this order; null or blank clears it.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  callbackPhone?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    maxLength: KEY_TAG_MAX_LENGTH,
    description: 'Key tag number or hook (AUT-4041); null or blank clears it.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(KEY_TAG_MAX_LENGTH)
  keyTag?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: Number,
    description:
      'Extra work up to this amount (cents) needs no callback; null clears it.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  approvalLimitCents?: number | null;

  @ApiPropertyOptional({ description: 'Odometer in km; cannot be cleared.' })
  @ValidateIf((dto: UpdateWorkshopOrderDto) => dto.odometer !== undefined)
  @IsInt()
  @Min(0)
  @Max(9_999_999)
  odometer?: number;

  @ApiPropertyOptional({
    description: 'Fuel level in percent; cannot be cleared.',
  })
  @ValidateIf((dto: UpdateWorkshopOrderDto) => dto.fuelLevel !== undefined)
  @IsInt()
  @Min(0)
  @Max(100)
  fuelLevel?: number;

  @ApiPropertyOptional({
    description: 'Saves an odometer below the last known reading.',
  })
  @IsOptional()
  @IsBoolean()
  confirmLowerOdometer?: boolean;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  bayId?: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String })
  @IsOptional()
  @IsUUID()
  mechanicId?: string | null;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    type: String,
    description: 'AUT-4906: service advisor, an active employee; null clears.',
  })
  @IsOptional()
  @IsUUID()
  serviceAdvisorId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601({ strict: true })
  scheduledStartAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601({ strict: true })
  scheduledEndAt?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Bay the caller saw before a move; the move answers 409 when it changed.',
  })
  @IsOptional()
  @IsUUID()
  expectedBayId?: string;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Start the caller saw before a move; null when it saw none.',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  expectedScheduledStartAt?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'End the caller saw before a move; null when it saw none.',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  expectedScheduledEndAt?: string | null;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    type: String,
    description: 'Payer; null clears it. Rejected once the order is invoiced.',
  })
  @IsOptional()
  @IsUUID()
  billToCustomerId?: string | null;

  @ApiPropertyOptional({
    description: 'Allows a blocked new payer; needs blockOverrideReason.',
  })
  @IsOptional()
  @IsBoolean()
  overrideCustomerBlock?: boolean;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  blockOverrideReason?: string;

  @ApiPropertyOptional({
    enum: WorkshopApproverKind,
    description: 'AUT-4588: who approves and gets the estimate.',
  })
  @ValidateIf((_dto, value: unknown) => value !== undefined)
  @IsEnum(WorkshopApproverKind)
  approverKind?: WorkshopApproverKind;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'The other contact; required with approverKind CONTACT.',
  })
  @ValidateIf(
    (dto: UpdateWorkshopOrderDto) =>
      dto.approverKind === WorkshopApproverKind.CONTACT,
  )
  @IsUUID()
  approverCustomerId?: string;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    maxLength: 100,
    description: "AUT-4588: the payer's order number; null clears it.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  payerOrderNumber?: string | null;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  siteId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  expectedSiteId?: string;

  @AllowPastStartField()
  allowPastStart?: boolean;

  @ApiPropertyOptional({
    description: 'Keeps a hand-typed bring time when the appointment moves.',
  })
  @IsOptional()
  @IsBoolean()
  keepBringAt?: boolean;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      'Undo of a move: the bring time from before (null = none), stored without rule, question or limit.',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  restoreBringAt?: string | null;

  @ApiPropertyOptional({
    description: 'With restoreBringAt: the time had been typed by hand.',
  })
  @IsOptional()
  @IsBoolean()
  restoreBringManual?: boolean;

  // AUT-4018: last known value per field; a different stored value answers 409 WORKSHOP_ORDER_FIELD_STALE.
  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsString()
  @MaxLength(EXPECTED_TEXT_MAX_LENGTH)
  expectedReportedIssue?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsString()
  @MaxLength(EXPECTED_TEXT_MAX_LENGTH)
  expectedNotes?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsString()
  @MaxLength(EXPECTED_TEXT_MAX_LENGTH)
  expectedWorkshopNote?: string | null;

  @ApiPropertyOptional({
    enum: WorkshopOrderPriority,
    enumName: 'WorkshopOrderPriority',
    nullable: true,
  })
  @IsOptional()
  @IsEnum(WorkshopOrderPriority)
  expectedPriority?: WorkshopOrderPriority | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsISO8601()
  expectedPickupPromisedAt?: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String })
  @IsOptional()
  @IsUUID()
  expectedServiceAdvisorId?: string | null;

  @ApiPropertyOptional({
    type: Object,
    additionalProperties: true,
    description:
      'AUT-4283: custom field values by key; only sent keys change, null clears. Not together with schedule, move or intake changes.',
  })
  @ValidateIf((_dto, value: unknown) => value !== undefined)
  @IsObject()
  custom_fields?: Record<string, unknown>;

  @ApiPropertyOptional({
    type: Object,
    additionalProperties: true,
    description:
      'AUT-4283: the custom field values the editor saw; a value changed meanwhile answers 409 WORKSHOP_ORDER_FIELD_STALE.',
  })
  @ValidateIf((_dto, value: unknown) => value !== undefined)
  @IsObject()
  expectedCustomFields?: Record<string, unknown>;

  @CreditLimitReasonField()
  creditLimitReason?: string;
}
