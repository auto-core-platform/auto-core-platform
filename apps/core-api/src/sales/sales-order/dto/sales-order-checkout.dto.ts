import { ApiProperty } from '@nestjs/swagger';
import { RegisterPaymentRegisterDto } from '../../../cash-register/payment/dto/register-payment.dto.js';
import {
  CHECKOUT_PAYMENT_WAYS,
  CheckoutInvoiceDto,
  type CheckoutPaymentWay,
} from '../../../invoices/checkout/checkout.dto.js';

export const CHECKOUT_BLOCKERS = [
  'CUSTOMER_BLOCKED',
  'DOWN_PAYMENT_UNPAID',
  'DOWN_PAYMENT_EXCEEDS_TOTAL',
  'NO_REGISTER',
] as const;
export type CheckoutBlocker = (typeof CHECKOUT_BLOCKERS)[number];

export class SalesOrderCheckoutDto {
  @ApiProperty() recipientName!: string;
  @ApiProperty({ type: String, nullable: true })
  recipientEmail!: string | null;

  @ApiProperty({ description: 'Gross before down payments, two decimals.' })
  gross!: string;

  @ApiProperty({ description: 'Down payments the invoice deducts.' })
  downPayments!: string;

  @ApiProperty({ description: 'Open amount after down payments and payments.' })
  amountToPay!: string;

  @ApiProperty({
    enum: CHECKOUT_PAYMENT_WAYS,
    nullable: true,
    description: 'Null: the company takes no cash or card in ACP.',
  })
  paymentWay!: CheckoutPaymentWay | null;

  @ApiProperty({ type: [RegisterPaymentRegisterDto] })
  registers!: RegisterPaymentRegisterDto[];

  @ApiProperty({ enum: CHECKOUT_BLOCKERS, nullable: true })
  blocker!: CheckoutBlocker | null;

  @ApiProperty({
    description:
      'AUT-4910: the recipient needs an order number and the order has none. Only an owner or admin with a reason can issue then.',
  })
  orderNumberMissing!: boolean;

  @ApiProperty({ type: CheckoutInvoiceDto, nullable: true })
  invoice!: CheckoutInvoiceDto | null;
}
