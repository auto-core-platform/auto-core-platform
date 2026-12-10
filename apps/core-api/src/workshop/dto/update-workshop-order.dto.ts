import { AllowPastStartField } from './allow-past-start.decorator.js';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsOptional, IsString, IsUUID } from 'class-validator';

export class UpdateWorkshopOrderDto {
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  reportedIssue?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  notes?: string;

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
  @IsString()
  scheduledStartAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  scheduledEndAt?: string;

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
