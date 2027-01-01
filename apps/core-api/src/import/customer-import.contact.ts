import { isEmail } from 'class-validator';
import { ISO_COUNTRY_CODES } from '../customer/customer-address.validation.js';
import { normalizeMatchEmail } from '../customer/customer-match.util.js';
import { normalizeImportCountry } from './import-german-values.js';
import type { ImportRowIssue } from './import.types.js';

/** Licence plate letters that German-speaking lists use as country. "CH" is already the ISO code. */
const COUNTRY_ABBREVIATIONS: ReadonlyMap<string, string> = new Map([
  ['A', 'AT'],
  ['D', 'DE'],
  ['I', 'IT'],
]);

/** Retired codes map to their successor ("UK" is "GB"). */
function canonicalRegion(code: string): string {
  return Intl.getCanonicalLocales(`und-${code}`)[0].slice('und-'.length);
}

/** Every German and English country name, lower case, to its ISO code. */
const CODE_BY_COUNTRY_NAME: ReadonlyMap<string, string> = (() => {
  const byName = new Map<string, string>();
  const current = ISO_COUNTRY_CODES.filter(
    (code) => canonicalRegion(code) === code,
  );
  for (const locale of ['de', 'en']) {
    const names = new Intl.DisplayNames([locale], { type: 'region' });
    for (const code of current) {
      byName.set(names.of(code)!.toLowerCase(), code);
    }
  }
  return byName;
})();

/** ISO 3166-1 alpha-2 code of a country written as code, abbreviation or name; null when unknown. */
export function resolveCustomerCountry(raw: string): string | null {
  const value = normalizeImportCountry(raw.trim());
  const upper = value.toUpperCase();
  if (ISO_COUNTRY_CODES.includes(upper)) {
    return canonicalRegion(upper);
  }
  return (
    COUNTRY_ABBREVIATIONS.get(upper) ??
    CODE_BY_COUNTRY_NAME.get(value.toLowerCase()) ??
    null
  );
}

export function readImportCountry(
  raw: string,
  warnings: ImportRowIssue[],
): string | null {
  if (!raw) {
    return null;
  }
  const code = resolveCustomerCountry(raw);
  if (!code) {
    warnings.push({
      code: 'IMPORT_CUSTOMER_COUNTRY_UNKNOWN',
      message: 'Unknown country; value not imported',
      field: 'address_country',
    });
  }
  return code;
}

export function readImportEmail(
  raw: string,
  warnings: ImportRowIssue[],
): string | null {
  const email = normalizeMatchEmail(raw);
  if (!email || (email.length <= 254 && isEmail(email))) {
    return email;
  }
  warnings.push({
    code: 'IMPORT_CUSTOMER_EMAIL_INVALID',
    message: 'Invalid email address; value not imported',
    field: 'email',
  });
  return null;
}

/** Only a value without any digit is dropped: legacy lists add notes to real numbers. */
export function readImportPhone(
  raw: string,
  warnings: ImportRowIssue[],
  field = 'phone',
): string | null {
  if (!raw || /\d/.test(raw)) {
    return raw || null;
  }
  warnings.push({
    code: 'IMPORT_CUSTOMER_PHONE_INVALID',
    message: 'Phone number has no digit; value not imported',
    field,
  });
  return null;
}
