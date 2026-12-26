import { BadRequestException } from '@nestjs/common';
import { isEmail } from 'class-validator';
import { isValidPhoneNumber } from '../common/decorators/phone-number.decorator.js';
import { normalizeVendorBank } from '../vendor/vendor-bank.js';
import {
  normalizeVendorText,
  normalizeVendorVatId,
} from '../vendor/vendor-tax-identity.validation.js';
import {
  cell,
  invalidIssue,
  requiredIssue,
} from './canonical-csv-cell.util.js';
import { parseImportAmount } from './import-german-values.js';
import type { ImportRowIssue } from './import.types.js';

export type VendorContact = {
  name: string;
  role: string | null;
  phone: string | null;
  email: string | null;
};

/** The supplier record fields besides name, numbers, e-mail, address and brands. */
export type VendorMasterFields = {
  phone: string | null;
  own_customer_number: string | null;
  vat_id: string | null;
  iban: string | null;
  bic: string | null;
  payment_term_days: number | null;
  skonto_days: number | null;
  skonto_percent: number | null;
  contact: VendorContact | null;
};

const MAX_DAYS = 365;

/** The same length limits as the supplier form, so an imported record can be saved again. */
const TEXT_LIMITS: Record<string, number> = {
  name: 200,
  account_number: 50,
  phone: 40,
  own_customer_number: 50,
  address_street: 200,
  address_zip: 20,
  address_city: 100,
  contact_name: 120,
  contact_role: 120,
};

export function checkVendorTextLimits(
  record: Record<string, string>,
  mapping: Record<string, string>,
  issues: ImportRowIssue[],
): void {
  for (const [field, max] of Object.entries(TEXT_LIMITS)) {
    if (cell(record, mapping, field).length > max) {
      issues.push(invalidIssue(field, `${field} is longer than ${max}`));
    }
  }
}

function readPhone(
  raw: string,
  field: string,
  issues: ImportRowIssue[],
): string | null {
  if (raw && !isValidPhoneNumber(raw)) {
    issues.push(invalidIssue(field, `${field} is not a phone number`));
  }
  return raw || null;
}

function readContact(
  record: Record<string, string>,
  mapping: Record<string, string>,
  issues: ImportRowIssue[],
): VendorContact | null {
  const name = cell(record, mapping, 'contact_name');
  const role = cell(record, mapping, 'contact_role') || null;
  const phone = readPhone(
    cell(record, mapping, 'contact_phone'),
    'contact_phone',
    issues,
  );
  const email = cell(record, mapping, 'contact_email') || null;
  if (email && !isEmail(email)) {
    issues.push(invalidIssue('contact_email', 'Invalid email address format'));
  }
  if (name) return { name, role, phone, email };
  if (role || phone || email) issues.push(requiredIssue('contact_name'));
  return null;
}

function readBank(
  record: Record<string, string>,
  mapping: Record<string, string>,
  issues: ImportRowIssue[],
): Pick<VendorMasterFields, 'iban' | 'bic'> {
  try {
    const bank = normalizeVendorBank({
      iban: cell(record, mapping, 'iban'),
      bic: cell(record, mapping, 'bic'),
    });
    return { iban: bank.iban ?? null, bic: bank.bic ?? null };
  } catch (error) {
    if (!(error instanceof BadRequestException)) throw error;
    const { field_issues } = error.getResponse() as {
      field_issues: Array<{ field: string; code: string }>;
    };
    for (const { field, code } of field_issues) {
      issues.push({ code, field, message: `${field} is invalid` });
    }
    return { iban: null, bic: null };
  }
}

function readDays(
  raw: string,
  field: string,
  issues: ImportRowIssue[],
): number | null {
  if (!raw) return null;
  if (!/^\d+$/.test(raw) || Number(raw) > MAX_DAYS) {
    issues.push(
      invalidIssue(field, `${field} must be a whole number up to ${MAX_DAYS}`),
    );
    return null;
  }
  return Number(raw);
}

/** "2", "2,5" or "2,5 %". */
function readPercent(raw: string, issues: ImportRowIssue[]): number | null {
  if (!raw) return null;
  const value = parseImportAmount(raw.replace(/\s*%$/, ''));
  if (value === null || value > 100) {
    issues.push(
      invalidIssue('skonto_percent', 'skonto_percent must be 0 to 100'),
    );
    return null;
  }
  return value;
}

export function readVendorMasterFields(
  record: Record<string, string>,
  mapping: Record<string, string>,
  issues: ImportRowIssue[],
): VendorMasterFields {
  return {
    phone: readPhone(cell(record, mapping, 'phone'), 'phone', issues),
    own_customer_number: normalizeVendorText(
      cell(record, mapping, 'own_customer_number'),
    ),
    vat_id: normalizeVendorVatId(cell(record, mapping, 'vat_id')),
    ...readBank(record, mapping, issues),
    payment_term_days: readDays(
      cell(record, mapping, 'payment_term_days'),
      'payment_term_days',
      issues,
    ),
    skonto_days: readDays(
      cell(record, mapping, 'skonto_days'),
      'skonto_days',
      issues,
    ),
    skonto_percent: readPercent(
      cell(record, mapping, 'skonto_percent'),
      issues,
    ),
    contact: readContact(record, mapping, issues),
  };
}
