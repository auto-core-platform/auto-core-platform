import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { VehiclePurchaseStatus } from '@prisma/client';
import { VEHICLE_PURCHASE_REVERSAL_BLOCKED } from '../vehicle-purchase.reversal.js';

const BLOCKED_CODES = [
  ...Object.values(VEHICLE_PURCHASE_REVERSAL_BLOCKED),
  'FISCAL_PERIOD_LOCKED' as const,
];

export class VehiclePurchaseReversalStatusDto {
  @ApiProperty()
  purchaseId!: string;

  @ApiProperty({ enum: VehiclePurchaseStatus })
  status!: VehiclePurchaseStatus;

  @ApiProperty()
  eligible!: boolean;

  @ApiProperty({ enum: BLOCKED_CODES, nullable: true })
  blockedCode!: (typeof BLOCKED_CODES)[number] | null;

  @ApiPropertyOptional({
    description:
      'Only on a cancellation: the plate from before the receipt that another car carries by now.',
  })
  plateNotRestored?: string;
}
