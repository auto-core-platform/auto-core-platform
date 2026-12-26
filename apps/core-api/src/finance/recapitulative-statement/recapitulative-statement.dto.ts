import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export class RecapitulativeStatementQueryDto {
  @ApiProperty({ example: '2027-01' })
  @Matches(MONTH)
  fromMonth!: string;

  @ApiProperty({ example: '2027-03' })
  @Matches(MONTH)
  toMonth!: string;
}

export class RecapitulativeStatementRowDto {
  @ApiProperty({ type: String, nullable: true })
  sellerVatId!: string | null;

  @ApiProperty()
  customerVatId!: string;

  @ApiProperty()
  customerName!: string;

  @ApiProperty({
    enum: ['SUPPLY', 'SERVICE'],
    description: 'Kind: supply of goods (L) or service (S)',
  })
  kind!: 'SUPPLY' | 'SERVICE';

  @ApiProperty({ description: 'Net amount in EUR, two decimals' })
  netAmount!: string;
}

export class RecapitulativeStatementDto {
  @ApiProperty({ type: [RecapitulativeStatementRowDto] })
  rows!: RecapitulativeStatementRowDto[];
}
