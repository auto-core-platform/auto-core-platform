import { AllowPastStartField } from './allow-past-start.decorator.js';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { WorkshopOrderPriority } from '@prisma/client';

/** The stored texts have no own limit; this is about what the JSON body limit lets through. */
const EXPECTED_TEXT_MAX_LENGTH = 100_000;

export class UpdateWorkshopOrderDto {
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  reportedIssue?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  notes?: string;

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

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  bayId?: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String })
  @IsOptional()
  @IsUUID()
  mechanicId?: string | null;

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
    nullable: true,
    type: String,
    description: 'Payer; null clears it. Rejected once the order is invoiced.',
  })
  @IsOptional()
  @IsUUID()
  billToCustomerId?: string | null;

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
}
