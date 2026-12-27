import { ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { IsObject, IsOptional } from 'class-validator';
import { CreateCustomerDto } from './create-customer.dto.js';

/** AUT-2827: the only fields the payment-terms route writes; same rules as on the customer itself. */
export class UpdateCustomerPaymentTermsDto extends PickType(CreateCustomerDto, [
  'payment_terms_days',
  'payment_terms_text',
  'payment_mode',
  'credit_limit',
  'parts_discount_percent',
] as const) {
  @ApiPropertyOptional({
    type: Object,
    additionalProperties: true,
    description:
      'The values the editor saw for the fields it changes. A field changed by someone else meanwhile refuses the save (CUSTOMER_FIELD_CONFLICT).',
  })
  @IsOptional()
  @IsObject()
  expected_values?: Record<string, unknown>;
}
