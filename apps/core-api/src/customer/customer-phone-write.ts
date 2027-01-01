import { BadRequestException } from '@nestjs/common';
import { isValidPhoneNumber } from '../common/decorators/phone-number.decorator.js';
import {
  CUSTOMER_PHONE_LIMIT,
  customerPhones,
  isSamePhone,
  preferredPhoneColumns,
  readFurtherPhones,
  toPhoneColumns,
  type CustomerPhone,
  type CustomerPhoneColumns,
  type StoredCustomerPhones,
} from './customer-phones.js';
import type { CustomerPhoneNumberInputDto } from './dto/customer-phone-number.dto.js';
import { CUSTOMER_VALIDATION_FAILED } from './dto/customer-validation-codes.js';

/** The phone part of a customer edit: the complete list, or only the preferred number. The list wins. */
export type CustomerPhoneWrite = {
  phone?: string | null;
  phone_numbers?: CustomerPhoneNumberInputDto[];
};

function refuse(
  code: string,
  message: string,
  issue: string,
  fields: string[],
): void {
  if (fields.length === 0) return;
  throw new BadRequestException({
    code,
    message,
    field_issues: fields.map((field) => ({ field, code: issue })),
  });
}

/** A stored number may come back unchanged, also when it breaks today's rule (imported legacy data). */
function assertPhoneList(
  list: readonly CustomerPhoneNumberInputDto[],
  stored: readonly CustomerPhone[],
): void {
  const known = new Set(stored.map((entry) => entry.phone));
  const fieldsOf = (isWrong: (phone: string, index: number) => boolean) =>
    list.flatMap((entry, index) =>
      isWrong(entry.phone.trim(), index)
        ? [`phone_numbers.${index}.phone`]
        : [],
    );
  refuse(
    CUSTOMER_VALIDATION_FAILED,
    'Invalid phone number.',
    'invalid_phone',
    fieldsOf(
      (phone) => !phone || (!known.has(phone) && !isValidPhoneNumber(phone)),
    ),
  );
  refuse(
    'CUSTOMER_PHONE_DUPLICATE',
    'The same phone number is listed twice.',
    'duplicate',
    fieldsOf((phone, index) =>
      list.slice(0, index).some((entry) => isSamePhone(entry.phone, phone)),
    ),
  );
  // A merge may have kept more than the limit; such a list may shrink, not grow.
  const limit = Math.max(CUSTOMER_PHONE_LIMIT, stored.length);
  refuse(
    'CUSTOMER_PHONE_LIMIT',
    'Too many phone numbers.',
    'max_items',
    list.length > limit ? ['phone_numbers'] : [],
  );
}

/** The phone columns this edit writes; null when it changes no number. Call after the row lock. */
export function customerPhoneWriteColumns(
  stored: StoredCustomerPhones,
  write: CustomerPhoneWrite,
): CustomerPhoneColumns | null {
  if (write.phone_numbers) {
    assertPhoneList(write.phone_numbers, customerPhones(stored));
    return toPhoneColumns(readFurtherPhones(write.phone_numbers));
  }
  return write.phone === undefined
    ? null
    : preferredPhoneColumns(stored, write.phone);
}

/** Adds the list to both sides of the "changed meanwhile" check when the edit sends it. */
export function phoneListForConflict(
  stored: StoredCustomerPhones,
  data: object,
  write: CustomerPhoneWrite,
): { stored: object; data: object } {
  return write.phone_numbers
    ? {
        stored: { ...stored, phone_numbers: customerPhones(stored) },
        data: { ...data, phone_numbers: write.phone_numbers },
      }
    : { stored, data };
}
