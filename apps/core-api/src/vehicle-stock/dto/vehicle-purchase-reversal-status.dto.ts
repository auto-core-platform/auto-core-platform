import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { VehiclePurchaseStatus } from '@prisma/client';
import { FISCAL_PERIOD_CLOSED_CODES } from '../../finance/fiscal-lock.helpers.js';
import { VEHICLE_PURCHASE_REVERSAL_BLOCKED } from '../vehicle-purchase.reversal.js';
import { VehicleBankPaymentDto } from './vehicle-bank-payment.dto.js';

const BLOCKED_CODES = [
  ...Object.values(VEHICLE_PURCHASE_REVERSAL_BLOCKED),
  ...FISCAL_PERIOD_CLOSED_CODES,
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
    type: () => VehicleBankPaymentDto,
    description: 'Only when the bank was paid: that payment (AUT-4601)',
  })
  bankPayment?: VehicleBankPaymentDto;

  @ApiPropertyOptional({
    description:
      'Only on a cancellation: the plate from before the receipt that another car carries by now.',
  })
  plateNotRestored?: string;
}
