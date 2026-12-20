import { ApiProperty } from '@nestjs/swagger';
import { VehicleSaleStatus } from '@prisma/client';

export const VEHICLE_SALE_REVERSAL_BLOCKED_CODES = [
  'VEHICLE_SALE_REVERSAL_NOT_INVOICED',
  'VEHICLE_SALE_REVERSAL_NOT_FULLY_CREDITED',
  'VEHICLE_SALE_REVERSAL_TRADE_IN',
  'VEHICLE_SALE_REVERSAL_NOT_MARGIN_STOCK',
  'VEHICLE_SALE_REVERSAL_VEHICLE_RESOLD',
] as const;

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
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Cost basis the vehicle returns to stock with.',
  })
  costBasis!: string | null;
}
