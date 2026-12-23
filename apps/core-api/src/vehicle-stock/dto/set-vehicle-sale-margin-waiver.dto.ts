import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class SetVehicleSaleMarginWaiverDto {
  @ApiProperty()
  @IsBoolean()
  waived!: boolean;
}
