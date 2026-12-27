import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { MaxVehiclePrice } from './vehicle-price-limit.js';

export class ConfirmedTradeInDto {
  @ApiProperty({ description: 'VIN of the confirmed trade-in vehicle.' })
  @IsString()
  @MaxLength(17)
  vin!: string;

  @ApiProperty({ description: 'Confirmed trade-in value.' })
  @IsNumber()
  @MaxVehiclePrice()
  allowance!: number;
}

export class ConfirmedSaleLineDto {
  @ApiProperty()
  @IsUUID()
  id!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(200)
  description!: string;

  @ApiProperty()
  @IsNumber()
  @Max(99_999)
  quantity!: number;

  @ApiProperty()
  @IsNumber()
  @MaxVehiclePrice()
  total_gross!: number;
}

export class ConfirmedVehicleSaleDto {
  @ApiProperty()
  @IsNumber()
  @MaxVehiclePrice()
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

  @ApiPropertyOptional({
    type: [ConfirmedSaleLineDto],
    description:
      'The confirmed positions besides the car. Omitted: a sale without any.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ConfirmedSaleLineDto)
  lines?: ConfirmedSaleLineDto[];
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

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'Payer, leasing and driver rows that stay when the car changes hands. All others end that day.',
  })
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID(undefined, { each: true })
  @IsOptional()
  keep_party_ids?: string[];
}
