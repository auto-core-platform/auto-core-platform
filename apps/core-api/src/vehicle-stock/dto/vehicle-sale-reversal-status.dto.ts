import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { VehicleSaleStatus } from '@prisma/client';
import { FISCAL_PERIOD_CLOSED_CODES } from '../../finance/fiscal-lock.helpers.js';
import { VehicleBankPaymentDto } from './vehicle-bank-payment.dto.js';
import { ClearedCustomFieldDto } from '../../vehicle/dto/cleared-custom-field.dto.js';

export const VEHICLE_SALE_REVERSAL_BLOCKED_CODES = [
  'VEHICLE_SALE_REVERSAL_NOT_INVOICED',
  'VEHICLE_SALE_REVERSAL_NOT_FULLY_CREDITED',
  'VEHICLE_SALE_REVERSAL_NOT_MARGIN_STOCK',
  'VEHICLE_SALE_REVERSAL_VEHICLE_RESOLD',
] as const;

export const VEHICLE_SALE_TRADE_IN_RETURN_BLOCKED_CODES = [
  'VEHICLE_PURCHASE_REVERSAL_NOT_RECEIVED',
  'VEHICLE_PURCHASE_REVERSAL_VEHICLE_SOLD',
  'VEHICLE_PURCHASE_REVERSAL_IN_PREP',
  'VEHICLE_PURCHASE_REVERSAL_RESERVED',
  'VEHICLE_PURCHASE_REVERSAL_BANK_PAID',
  ...FISCAL_PERIOD_CLOSED_CODES,
  'VEHICLE_SALE_TRADE_IN_CREDIT_USED',
] as const;

export type VehicleSaleTradeInReturnBlockedCode =
  (typeof VEHICLE_SALE_TRADE_IN_RETURN_BLOCKED_CODES)[number];

/** The traded-in car of the sale: it is kept, or returned while nothing blocks it (AUT-4418). */
export class VehicleSaleTradeInReturnDto {
  @ApiProperty() vehicleLabel!: string;
  @ApiProperty({
    enum: VEHICLE_SALE_TRADE_IN_RETURN_BLOCKED_CODES,
    nullable: true,
    type: String,
  })
  returnBlockedCode!: VehicleSaleTradeInReturnBlockedCode | null;
  @ApiProperty({
    description:
      'Keeping the car needs a purchase price correction by hand: it is sold (AUT-4240)',
  })
  correctByHand!: boolean;
  @ApiPropertyOptional({
    type: () => VehicleBankPaymentDto,
    description: 'Only when the bank was paid: that payment (AUT-4601)',
  })
  bankPayment?: VehicleBankPaymentDto;
}

/** Whether a sale may be taken back into stock, and if not, why. */
export class VehicleSaleReversalStatusDto {
  @ApiProperty() saleId!: string;
  @ApiProperty() saleNumber!: string;
  @ApiProperty() vehicleId!: string;
  @ApiProperty({ enum: VehicleSaleStatus, enumName: 'VehicleSaleStatus' })
  status!: VehicleSaleStatus;
  @ApiProperty() eligible!: boolean;
  @ApiProperty({
    enum: VEHICLE_SALE_REVERSAL_BLOCKED_CODES,
    nullable: true,
    type: String,
  })
  blockedCode!: (typeof VEHICLE_SALE_REVERSAL_BLOCKED_CODES)[number] | null;
  @ApiProperty({ type: VehicleSaleTradeInReturnDto, nullable: true })
  tradeIn!: VehicleSaleTradeInReturnDto | null;
  @ApiPropertyOptional({
    type: () => [ClearedCustomFieldDto],
    description:
      'Only on a reversal that removed the owner: the custom fields it cleared.',
  })
  cleared_custom_fields?: ClearedCustomFieldDto[];
}
