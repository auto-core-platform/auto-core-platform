import { BadRequestException } from '@nestjs/common';
import { CustomerType } from '@prisma/client';

export const CUSTOMER_NAME_REQUIRED_CODE = 'CUSTOMER_NAME_REQUIRED';

type CustomerNameFields = {
  type?: CustomerType | null;
  company_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
};

function hasText(value: string | null | undefined): boolean {
  return (value ?? '').trim().length > 0;
}

/**
 * A customer needs a name to be found and picked: a private customer needs a first or last name, a company a company
 * name. Whitespace counts as empty.
 */
export function assertCustomerNamePresent(fields: CustomerNameFields): void {
  const named =
    fields.type === CustomerType.COMPANY
      ? hasText(fields.company_name)
      : hasText(fields.first_name) || hasText(fields.last_name);
  if (named) {
    return;
  }
  const company = fields.type === CustomerType.COMPANY;
  throw new BadRequestException({
    code: CUSTOMER_NAME_REQUIRED_CODE,
    message: company
      ? 'company_name is required for a company customer'
      : 'first_name or last_name is required for a private customer',
    field: company ? 'company_name' : 'last_name',
  });
}

const NAME_KEYS = ['type', 'company_name', 'first_name', 'last_name'] as const;

/** On a PATCH the rule applies to the merged result, and only when the patch touches a name field or the type. */
export function assertCustomerNameOnUpdate(
  existing: CustomerNameFields,
  patch: CustomerNameFields,
): void {
  if (NAME_KEYS.every((key) => patch[key] === undefined)) {
    return;
  }
  const merged: CustomerNameFields = {};
  for (const key of NAME_KEYS) {
    Object.assign(merged, {
      [key]: patch[key] !== undefined ? patch[key] : existing[key],
    });
  }
  assertCustomerNamePresent(merged);
}

const FULL_NAME_KEYS = [...NAME_KEYS] as const;

/**
 * AUT-2479: invoicing needs the full identity, so a private customer needs BOTH first and last name and a company a
 * company name. Used on the customer create/update paths; legacy rows with one name stay readable.
 */
export function assertCustomerFullNamePresent(
  fields: CustomerNameFields,
): void {
  const company = fields.type === CustomerType.COMPANY;
  const missing = company
    ? hasText(fields.company_name)
      ? []
      : ['company_name']
    : [
        ...(hasText(fields.first_name) ? [] : ['first_name']),
        ...(hasText(fields.last_name) ? [] : ['last_name']),
      ];
  if (missing.length === 0) {
    return;
  }
  throw new BadRequestException({
    code: CUSTOMER_NAME_REQUIRED_CODE,
    message: company
      ? 'company_name is required for a company customer'
      : 'first_name and last_name are required for a private customer',
    field: missing[0],
    field_issues: missing.map((field) => ({ field, code: 'blank' })),
  });
}

/** On a PATCH the full-name rule applies to the merged result, and only when the patch touches a name field or the type. */
export function assertCustomerFullNameOnUpdate(
  existing: CustomerNameFields,
  patch: CustomerNameFields,
): void {
  if (FULL_NAME_KEYS.every((key) => patch[key] === undefined)) {
    return;
  }
  const merged: CustomerNameFields = {};
  for (const key of FULL_NAME_KEYS) {
    Object.assign(merged, {
      [key]: patch[key] !== undefined ? patch[key] : existing[key],
    });
  }
  assertCustomerFullNamePresent(merged);
}
