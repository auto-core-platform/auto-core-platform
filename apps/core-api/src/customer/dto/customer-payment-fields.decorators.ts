import { ApiProperty } from '@nestjs/swagger';
import { CustomerPaymentMode } from '@prisma/client';

/** AUT-4520: the same response fields on the customer and its detail. */
export const ApiPaymentMode = () =>
  ApiProperty({
    enum: CustomerPaymentMode,
    enumName: 'CustomerPaymentMode',
    required: false,
    nullable: true,
  });

export const ApiCreditLimit = () =>
  ApiProperty({ type: String, required: false, nullable: true });
