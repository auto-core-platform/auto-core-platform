import { ApiProperty } from '@nestjs/swagger';
import {
  MASTER_DATA_TEXT_ERROR_CODES,
  TrimmedNonEmptyString,
} from '../../common/decorators/trimmed-non-empty-string.decorator.js';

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
}
