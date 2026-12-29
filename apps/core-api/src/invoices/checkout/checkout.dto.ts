import { ApiProperty } from '@nestjs/swagger';

/** How cash and card are taken for the order's company (AUT-4731). */
export const CHECKOUT_PAYMENT_WAYS = [
  'REGISTER',
  'EXTERNAL_KASSE',
  'SIGNED',
] as const;
export type CheckoutPaymentWay = (typeof CHECKOUT_PAYMENT_WAYS)[number];

export class CheckoutInvoiceDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: String, nullable: true }) number!: string | null;
  @ApiProperty({
    enum: ['DRAFT', 'FINALIZED', 'ISSUED', 'PAID', 'CANCELLED'],
  })
  status!: string;
}
