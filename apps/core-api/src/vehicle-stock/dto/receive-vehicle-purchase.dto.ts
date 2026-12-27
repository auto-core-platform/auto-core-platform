import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsUUID,
} from 'class-validator';

export class ReceiveVehiclePurchaseDto {
  @ApiPropertyOptional({
    description:
      'Confirms that year, make and model of the known vehicle are overwritten by the purchase data.',
  })
  @IsOptional()
  @IsBoolean()
  confirm_stock_data_overwrite?: boolean;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'Payer, leasing and driver rows that stay on the known car. All others end with the stock intake.',
  })
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID(undefined, { each: true })
  @IsOptional()
  keep_party_ids?: string[];
}
