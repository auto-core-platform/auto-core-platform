import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CostBearer } from '@prisma/client';
import { RegisterPaymentRegisterDto } from '../../cash-register/payment/dto/register-payment.dto.js';
import { InvoiceDiscountTakeoverDto } from '../../sales/dto/invoice-response.dto.js';
import {
  CHECKOUT_PAYMENT_WAYS,
  CheckoutInvoiceDto,
  type CheckoutPaymentWay,
} from './checkout.dto.js';

/** The checks that would refuse creating or issuing, told before the confirmation (AUT-4738). */
export const WORKSHOP_CHECKOUT_BLOCKERS = [
  'PARTS_INCOMPLETE',
  'ESTIMATE_NOT_APPROVED',
  'EXTRA_WORK_UNCONFIRMED',
  'PAYER_MISSING',
  'CUSTOMER_BLOCKED',
  'ORDER_NUMBER_MISSING',
  'APPROVAL_MISSING',
  'CUSTOMER_DATA_INCOMPLETE',
  'BILL_TO_CHANGED',
  'DRAFT_STALE',
  'DRAFT_BEARER_MISSING',
  'DOWN_PAYMENT_UNPAID',
  'DOWN_PAYMENT_EXCEEDS_TOTAL',
  'NO_REGISTER',
] as const;
export type WorkshopCheckoutBlocker =
  (typeof WORKSHOP_CHECKOUT_BLOCKERS)[number];

export class WorkshopCheckoutOpenDraftDto {
  @ApiProperty({ enum: CostBearer, enumName: 'CostBearer' })
  costBearer!: CostBearer;

  @ApiProperty({ description: 'Gross, two decimals.' })
  gross!: string;
}

export class WorkshopOrderCheckoutDto {
  @ApiProperty({ description: "The order's site; its register takes cash." })
  siteId!: string;

  @ApiProperty() recipientName!: string;
  @ApiProperty({ type: String, nullable: true })
  recipientEmail!: string | null;

  @ApiProperty({ description: "The customer's share before down payments." })
  gross!: string;

  @ApiProperty({ description: 'Down payments the invoice deducts.' })
  downPayments!: string;

  @ApiProperty({ description: 'Open amount of the customer.' })
  amountToPay!: string;

  @ApiProperty({
    enum: CHECKOUT_PAYMENT_WAYS,
    nullable: true,
    description: 'Null: the company takes no cash or card in ACP.',
  })
  paymentWay!: CheckoutPaymentWay | null;

  @ApiProperty({ type: [RegisterPaymentRegisterDto] })
  registers!: RegisterPaymentRegisterDto[];

  @ApiProperty({ enum: WORKSHOP_CHECKOUT_BLOCKERS, isArray: true })
  blockers!: WorkshopCheckoutBlocker[];

  @ApiProperty({
    type: CheckoutInvoiceDto,
    nullable: true,
    description: "The customer's invoice of this billing round.",
  })
  invoice!: CheckoutInvoiceDto | null;

  @ApiProperty({ description: 'Creating the drafts is still to be done.' })
  createsDrafts!: boolean;

  @ApiProperty({
    type: [WorkshopCheckoutOpenDraftDto],
    description: 'Warranty and goodwill invoices that stay drafts.',
  })
  openDrafts!: WorkshopCheckoutOpenDraftDto[];

  @ApiPropertyOptional({
    type: () => InvoiceDiscountTakeoverDto,
    description:
      "Discount the customer's draft takes over from the credited invoice; only while that draft is still to be created.",
  })
  discountTakeover?: InvoiceDiscountTakeoverDto;
}
