import { BadRequestException } from '@nestjs/common';
import { isValidPhoneNumber } from '../common/decorators/phone-number.decorator.js';

type PhoneInput = string | null | undefined;

const trimmed = (value: PhoneInput): string => value?.trim() ?? '';

/**
 * Phone rule for a vendor write (AUT-2602). A form resends the whole contact list and the vendor phone with every
 * change, so a stored legacy value that comes back unchanged stays valid; only new or changed phones are checked.
 */
export function assertVendorPhones(
  input: { phone?: PhoneInput; contacts?: { phone?: PhoneInput }[] },
  stored: { phone?: PhoneInput; contacts?: unknown },
): void {
  const storedContacts = Array.isArray(stored.contacts)
    ? (stored.contacts as { phone?: PhoneInput }[])
    : [];
  const known = new Set(
    [stored.phone, ...storedContacts.map((c) => c?.phone)].map(trimmed),
  );
  const fields: string[] = [];
  const check = (field: string, phone: PhoneInput) => {
    const value = trimmed(phone);
    if (value && !known.has(value) && !isValidPhoneNumber(value)) {
      fields.push(field);
    }
  };
  check('phone', input.phone);
  (input.contacts ?? []).forEach((contact, index) =>
    check(`contacts.${index}.phone`, contact.phone),
  );
  if (fields.length === 0) return;
  throw new BadRequestException({
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    field_issues: fields.map((field) => ({ field, code: 'invalid_format' })),
  });
}
