import type { Prisma } from '@prisma/client';
import { omitCustomFields } from '../custom-fields/custom-fields.validation.js';
import { confirmationAfterEmailWrite } from './customer-contact-email.js';
import { normalizeCustomerVatId } from './customer-vat-id.validation.js';
import type { UpdateCustomerDto } from './dto/update-customer.dto.js';

/** The Prisma update payload of a customer edit: the DTO, the block change, custom fields, normalized VAT ID and email confirmation. */
export function buildCustomerUpdateData(
  existingEmail: string | null,
  dto: UpdateCustomerDto,
  blockUpdate: Prisma.CustomerUncheckedUpdateInput,
  validatedCustomFields: Prisma.InputJsonValue | undefined,
): Prisma.CustomerUncheckedUpdateInput {
  const data: Prisma.CustomerUncheckedUpdateInput = {
    ...omitCustomFields(dto),
    ...blockUpdate,
    ...(validatedCustomFields !== undefined
      ? { custom_fields: validatedCustomFields }
      : {}),
  };
  if (dto.vat_id !== undefined) {
    data.vat_id = normalizeCustomerVatId(dto.vat_id);
  }
  if (confirmationAfterEmailWrite(existingEmail, dto) === false) {
    data.contact_email_ok = false;
  }
  return data;
}
