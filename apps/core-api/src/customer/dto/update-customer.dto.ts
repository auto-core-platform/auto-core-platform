import { ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsObject,
  IsOptional,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { CreateCustomerDto } from './create-customer.dto.js';
import { CustomerPhoneNumberInputDto } from './customer-phone-number.dto.js';

/** Guards the request size only; the rule of five numbers lives in the service (CUSTOMER_PHONE_LIMIT). */
const PHONE_NUMBERS_MAX_ITEMS = 50;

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
    type: () => [CustomerPhoneNumberInputDto],
    maxItems: PHONE_NUMBERS_MAX_ITEMS,
    description:
      'The complete list of phone numbers, preferred number first. An empty list removes all. Wins over `phone` when both are sent.',
  })
  @ValidateIf((_dto, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(PHONE_NUMBERS_MAX_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => CustomerPhoneNumberInputDto)
  phone_numbers?: CustomerPhoneNumberInputDto[];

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
