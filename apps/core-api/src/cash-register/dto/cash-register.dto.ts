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

  @ApiProperty({ type: String, nullable: true })
  serialNumber!: string | null;

  @ApiProperty({ enum: ['TEST', 'LIVE'] })
  env!: 'TEST' | 'LIVE';

  @ApiProperty({
    enum: ['PENDING_SETUP', 'ACTIVE', 'OUTAGE', 'DECOMMISSIONED'],
  })
  state!: 'PENDING_SETUP' | 'ACTIVE' | 'OUTAGE' | 'DECOMMISSIONED';
}

export class SiteCashRegistersDto {
  @ApiProperty({
    enum: ['COUNTRY', 'MODE'],
    nullable: true,
    description:
      'Why no register can be created: not a German site, or another fiscal mode.',
  })
  blocker!: 'COUNTRY' | 'MODE' | null;

  @ApiProperty({ type: [CashRegisterDto] })
  registers!: CashRegisterDto[];
}
