import { CustomerType, type Prisma } from '@prisma/client';
import { omitCustomFields } from '../custom-fields/custom-fields.validation.js';
import { confirmationAfterEmailWrite } from './customer-contact-email.js';
import { normalizeCustomerVatId } from './customer-vat-id.validation.js';
import type { UpdateCustomerDto } from './dto/update-customer.dto.js';

/** The Prisma update payload of a customer edit: the DTO, the block change, custom fields, normalized VAT ID and email confirmation. */
export function buildCustomerUpdateData(
  existing: { email: string | null; type: CustomerType },
  dto: UpdateCustomerDto,
  blockUpdate: Prisma.CustomerUncheckedUpdateInput,
  validatedCustomFields: Prisma.InputJsonValue | undefined,
): Prisma.CustomerUncheckedUpdateInput {
  // `expected_values` only guards the write (AUT-4447); it is no column. The phone columns are computed after the
  // row lock (customer-phone-write.ts); `phone` stays here for the "changed meanwhile" check.
  const {
    expected_values: expected,
    phone_numbers: phoneNumbers,
    ...sent
  } = omitCustomFields(dto);
  void expected;
  if (phoneNumbers) delete sent.phone;
  const data: Prisma.CustomerUncheckedUpdateInput = {
    ...sent,
    ...blockUpdate,
    ...(validatedCustomFields !== undefined
      ? { custom_fields: validatedCustomFields }
      : {}),
  };
  if (dto.vat_id !== undefined) {
    data.vat_id = normalizeCustomerVatId(dto.vat_id);
  }
  // AUT-2672: a customer turned private keeps no company data (list and MCP show the person name).
  if (
    dto.type === CustomerType.PRIVATE &&
    existing.type === CustomerType.COMPANY
  ) {
    data.company_name = null;
    data.vat_id = null;
  }
  if (confirmationAfterEmailWrite(existing.email, dto) === false) {
    data.contact_email_ok = false;
  }
  return data;
}
