import { ApiProperty } from '@nestjs/swagger';
import { LegalEntityCountry } from '@prisma/client';
import { CustomerResponseDto } from '../../../customer/dto/customer-response.dto.js';

export class WalkInSaleResponseDto {
  @ApiProperty({ type: () => CustomerResponseDto })
  customer!: CustomerResponseDto;

  @ApiProperty({
    description:
      'Highest gross total of an invoice without customer data, two decimals.',
    example: '400.00',
  })
  limitGross!: string;

  @ApiProperty({
    enum: LegalEntityCountry,
    enumName: 'LegalEntityCountry',
  })
  countryIso!: LegalEntityCountry;
}
