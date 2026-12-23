import { AllowPastStartField } from './allow-past-start.decorator.js';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import { WorkshopOrderPriority } from '@prisma/client';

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
}
