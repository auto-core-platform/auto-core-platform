import { ApiProperty } from '@nestjs/swagger';
import { PayoutWay } from '@prisma/client';

export class CreditPayoutRegisterDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class CreditPayoutOptionsDto {
  @ApiProperty({
    enum: ['ACP_REGISTER', 'OWN_REGISTER', 'NOT_AVAILABLE'],
    description:
      'What "register" means here: an ACP register, the site\'s own one, or not possible yet.',
  })
  register!: 'ACP_REGISTER' | 'OWN_REGISTER' | 'NOT_AVAILABLE';

  @ApiProperty({ type: [CreditPayoutRegisterDto] })
  registers!: CreditPayoutRegisterDto[];

  @ApiProperty({
    enum: PayoutWay,
    isArray: true,
    description: 'How the customer paid this invoice.',
  })
  paidBy!: PayoutWay[];
}
