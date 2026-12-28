import { ApiProperty } from '@nestjs/swagger';
import { RegisterPaymentRegisterDto } from '../../../cash-register/payment/dto/register-payment.dto.js';

/** How cash and card are taken for the order's company (AUT-4731). */
export const CHECKOUT_PAYMENT_WAYS = [
  'REGISTER',
  'EXTERNAL_KASSE',
  'SIGNED',
] as const;
export type CheckoutPaymentWay = (typeof CHECKOUT_PAYMENT_WAYS)[number];

export const CHECKOUT_BLOCKERS = [
  'CUSTOMER_BLOCKED',
  'DOWN_PAYMENT_UNPAID',
  'DOWN_PAYMENT_EXCEEDS_TOTAL',
  'NO_REGISTER',
] as const;
export type CheckoutBlocker = (typeof CHECKOUT_BLOCKERS)[number];

export class CheckoutInvoiceDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: String, nullable: true }) number!: string | null;
  @ApiProperty({
    enum: ['DRAFT', 'FINALIZED', 'ISSUED', 'PAID', 'CANCELLED'],
  })
  status!: string;
}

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

  @ApiProperty({ type: CheckoutInvoiceDto, nullable: true })
  invoice!: CheckoutInvoiceDto | null;
}
