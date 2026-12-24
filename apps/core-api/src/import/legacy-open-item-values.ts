import { parseIsoDay } from './canonical-csv-cell.util.js';
import { toIsoDayText } from './import-german-values.js';
import { tryParseMoneyToCents } from './migration-money.util.js';

/**
 * Readers for open_items cells as old systems export them (AUT-2967). Canonical CSV 1.1 values are
 * read as before; a value that could mean two amounts ("1.234") is null, never converted.
 */

/** "1234,56", "1.234,56", "-12,5": a decimal comma, dots only as complete thousands groups. */
const GERMAN_AMOUNT = /^(-?)(0|[1-9]\d*|[1-9]\d{0,2}(?:\.\d{3})+),(\d{1,2})$/;
/** "1234": whole euros without any separator. */
const WHOLE_AMOUNT = /^-?(0|[1-9]\d*)$/;

export function toCanonicalAmount(raw: string): string {
  const german = GERMAN_AMOUNT.exec(raw);
  if (german) {
    const [, sign, whole, cents] = german;
    return `${sign}${whole.replace(/\./g, '')}.${cents.padEnd(2, '0')}`;
  }
  return WHOLE_AMOUNT.test(raw) ? `${raw}.00` : raw;
}

/** Signed amount in cents, or null when the text is not exactly one amount. */
export function parseOpenItemCents(raw: string): bigint | null {
  return tryParseMoneyToCents(toCanonicalAmount(raw));
}

/** `YYYY-MM-DD` or `TT.MM.JJJJ` as an ISO day, or null. */
export function parseOpenItemDay(raw: string): string | null {
  return parseIsoDay(toIsoDayText(raw));
}

const GERMAN_DOC_TYPES: Record<string, string> = {
  rechnung: 'INVOICE',
  gutschrift: 'CREDIT_MEMO',
  zahlung: 'PAYMENT',
  rückzahlung: 'REFUND',
  mahngebühr: 'REMINDER_FEE',
};

/** Program code of a German document type word; other input stays as it is. */
export function normalizeOpenItemDocType(raw: string): string {
  const key = raw.toLowerCase();
  return Object.hasOwn(GERMAN_DOC_TYPES, key) ? GERMAN_DOC_TYPES[key] : raw;
}

const HOLD_VALUES: Record<string, boolean> = {
  '': false,
  false: false,
  nein: false,
  true: true,
  ja: true,
};

/** Retention hold; a blank cell means no hold. Null for any other word. */
export function parseOpenItemHold(raw: string): boolean | null {
  const key = raw.toLowerCase();
  return Object.hasOwn(HOLD_VALUES, key) ? HOLD_VALUES[key] : null;
}
