import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsNumber, Min } from 'class-validator';
import { MaxVehiclePrice } from './vehicle-price-limit.js';

export class AddVehiclePurchasePriceDto {
  @ApiProperty({
    description:
      'Purchase price in EUR (two decimals), with the same meaning as on a normal purchase.',
  })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @MaxVehiclePrice()
  purchase_price!: number;
}
