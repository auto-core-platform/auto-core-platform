import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

export class ReceiveVehiclePurchaseDto {
  @ApiPropertyOptional({
    description:
      'Confirms that year, make and model of the known vehicle are overwritten by the purchase data.',
  })
  @IsOptional()
  @IsBoolean()
  confirm_stock_data_overwrite?: boolean;
}
