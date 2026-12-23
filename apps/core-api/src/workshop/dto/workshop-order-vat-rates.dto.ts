import { ApiProperty } from '@nestjs/swagger';

/** AUT-4343: the VAT rate a line of the order without an own rate gets, per line type, in percent. */
export class WorkshopOrderVatRatesResponseDto {
  @ApiProperty({ example: '19.00', description: 'Decimal string, two places.' })
  PART!: string;

  @ApiProperty({ example: '19.00', description: 'Decimal string, two places.' })
  LABOR!: string;

  @ApiProperty({ example: '19.00', description: 'Decimal string, two places.' })
  FEE!: string;
}
