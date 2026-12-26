import { ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsObject, IsOptional, ValidateIf } from 'class-validator';
import { CreateCustomerDto } from './create-customer.dto.js';

// PartialType adds IsOptional to every field it inherits, and IsOptional skips null. The flag is declared here with
// its own rule instead, so a PATCH cannot send null into the NOT NULL column (ADR-0025 §8).
export class UpdateCustomerDto extends PartialType(
  OmitType(CreateCustomerDto, ['contact_email_ok'] as const),
) {
  @ApiPropertyOptional()
  @ValidateIf((_dto, value: unknown) => value !== undefined)
  @IsBoolean()
  contact_email_ok?: boolean;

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
