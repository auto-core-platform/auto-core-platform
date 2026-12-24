import { AllowPastStartField } from './allow-past-start.decorator.js';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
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
}
