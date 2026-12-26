import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, Max, Min } from 'class-validator';
import {
  MASTER_DATA_TEXT_ERROR_CODES,
  TrimmedNonEmptyString,
} from '../../common/decorators/trimmed-non-empty-string.decorator.js';

const MAX_CASH_LIMIT = 100_000;

export class CreateCashRegisterDto {
  @ApiProperty({ maxLength: 60, example: 'Werkstatt' })
  @TrimmedNonEmptyString(60, MASTER_DATA_TEXT_ERROR_CODES)
  name!: string;
}

export class CashRegisterDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: ['AT', 'DE'] })
  country!: 'AT' | 'DE';

  @ApiProperty({ type: String, nullable: true })
  serialNumber!: string | null;

  @ApiProperty({ enum: ['TEST', 'LIVE'] })
  env!: 'TEST' | 'LIVE';

  @ApiProperty({
    enum: ['PENDING_SETUP', 'ACTIVE', 'OUTAGE', 'DECOMMISSIONED'],
  })
  state!: 'PENDING_SETUP' | 'ACTIVE' | 'OUTAGE' | 'DECOMMISSIONED';

  @ApiProperty({
    enum: ['PENDING', 'OK', 'FAILED'],
    nullable: true,
    description:
      'Austria: FinanzOnline check of the start receipt; null before it exists.',
  })
  startCheck!: 'PENDING' | 'OK' | 'FAILED' | null;
}

/** Limits of the company (AUT-4575), in EUR; above them a second person confirms. */
export class CashLimitsDto {
  @ApiProperty({ example: 100 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_CASH_LIMIT)
  smallExpense!: number;

  @ApiProperty({ example: 10 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_CASH_LIMIT)
  countDifference!: number;
}

export class SiteCashRegistersDto {
  @ApiProperty({
    enum: ['COUNTRY', 'MODE'],
    nullable: true,
    description:
      'Why no register can be created: no register for this country, or another fiscal mode.',
  })
  blocker!: 'COUNTRY' | 'MODE' | null;

  @ApiProperty({ enum: ['AT', 'DE'] })
  country!: 'AT' | 'DE';

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'Austria: when the provider last accepted the FinanzOnline register user.',
  })
  finanzOnlineVerifiedAt!: string | null;

  @ApiProperty({ type: [CashRegisterDto] })
  registers!: CashRegisterDto[];

  @ApiProperty({ type: CashLimitsDto })
  limits!: CashLimitsDto;
}
