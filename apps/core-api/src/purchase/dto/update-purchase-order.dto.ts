import { IsOptional, IsString, Matches, ValidateIf } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdatePurchaseOrderDto {
  @ApiPropertyOptional({
    description:
      'Target site ID to retarget this purchase order to (DRAFT only)',
    example: 'site-uuid',
  })
  @IsOptional()
  @IsString()
  siteId?: string;

  @ApiPropertyOptional({
    description: 'Expected site ID for optimistic concurrency checks',
    example: 'site-uuid',
  })
  @IsOptional()
  @IsString()
  expectedSiteId?: string;

  @ApiPropertyOptional({
    description:
      'Expected delivery day (YYYY-MM-DD); null clears it. Not allowed on completed orders.',
    example: '2026-12-24',
    nullable: true,
    type: String,
    format: 'date',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'expectedDeliveryDate must be a YYYY-MM-DD date',
  })
  expectedDeliveryDate?: string | null;
}
