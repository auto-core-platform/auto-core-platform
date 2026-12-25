import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

export const VEHICLE_SALE_TRADE_IN_CHOICES = ['KEEP', 'RETURN'] as const;

export type VehicleSaleTradeInChoice =
  (typeof VEHICLE_SALE_TRADE_IN_CHOICES)[number];

export class ReverseVehicleSaleDto {
  @ApiPropertyOptional({
    enum: VEHICLE_SALE_TRADE_IN_CHOICES,
    default: 'KEEP',
    description:
      'What happens to the traded-in car; ignored without a trade-in (AUT-4418).',
  })
  @IsOptional()
  @IsIn(VEHICLE_SALE_TRADE_IN_CHOICES)
  trade_in?: VehicleSaleTradeInChoice;
}
