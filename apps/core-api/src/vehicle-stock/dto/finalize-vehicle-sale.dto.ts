import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class ConfirmedTradeInDto {
  @ApiProperty({ description: 'VIN of the confirmed trade-in vehicle.' })
  @IsString()
  vin!: string;

  @ApiProperty({ description: 'Confirmed trade-in value.' })
  @IsNumber()
  allowance!: number;
}

export class ConfirmedVehicleSaleDto {
  @ApiProperty()
  @IsNumber()
  sale_price!: number;

  @ApiProperty()
  @IsUUID()
  customer_id!: string;

  @ApiProperty({
    type: ConfirmedTradeInDto,
    nullable: true,
    description: 'Null when the user confirmed a sale without a trade-in.',
  })
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => ConfirmedTradeInDto)
  trade_in!: ConfirmedTradeInDto | null;
}

export class FinalizeVehicleSaleDto {
  @ApiPropertyOptional({
    type: ConfirmedVehicleSaleDto,
    description:
      'What the user confirmed. A draft that differs is refused with VEHICLE_SALE_DRAFT_CHANGED.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConfirmedVehicleSaleDto)
  confirmed?: ConfirmedVehicleSaleDto;
}
