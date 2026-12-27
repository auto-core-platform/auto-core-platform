import {
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';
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
  @IsCalendarDate('DATE_INVALID')
  expectedDeliveryDate?: string | null;

  @ApiPropertyOptional({
    description:
      'Store a delivery day before the order date (PURCHASE_DELIVERY_BEFORE_ORDER_DATE) or more than one year ahead (PURCHASE_DELIVERY_TOO_FAR_AHEAD).',
  })
  @IsOptional()
  @IsBoolean()
  confirmDeliveryDate?: boolean;

  @ApiPropertyOptional({
    description:
      'Remark to the supplier (DRAFT only); null or blank clears it.',
    nullable: true,
    type: String,
    maxLength: 500,
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(500)
  supplierNote?: string | null;
}
