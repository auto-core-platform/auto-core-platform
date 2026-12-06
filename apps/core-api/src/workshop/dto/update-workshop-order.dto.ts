import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, IsUUID } from 'class-validator';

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
    description:
      'Explicitly allow a scheduled start in the past (retroactive entry). Without it the API rejects starts before now minus tolerance.',
  })
  @IsOptional()
  @IsBoolean()
  allowPastStart?: boolean;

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
}
