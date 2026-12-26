import { PickType } from '@nestjs/swagger';
import { CreateCustomerDto } from './create-customer.dto.js';

/** AUT-2827: the only fields the payment-terms route writes; same rules as on the customer itself. */
export class UpdateCustomerPaymentTermsDto extends PickType(CreateCustomerDto, [
  'payment_terms_days',
  'payment_terms_text',
  'payment_mode',
  'credit_limit',
] as const) {}
