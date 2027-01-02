import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  creditNoteStale,
  invoiceNotDraft,
  workshopOrderAlreadyInvoiced,
} from './invoice-state-errors.js';
import { CLIENT_SAFE_HTTP_ERROR_CODES } from './client-safe-http-error-codes.js';

const CODES = [
  'WORKSHOP_ORDER_ALREADY_INVOICED',
  'INVOICE_NOT_DRAFT',
  'CREDIT_NOTE_STALE',
  'CREDIT_QUANTITY_NOT_POSITIVE',
  'BANK_ALLOCATION_INVALID_AMOUNT',
  'BANK_FOREIGN_CURRENCY',
  'BANK_INVOICE_NOT_OPEN',
  'BANK_INVOICE_NOT_FOUND',
  'BANK_ALLOCATION_EXCEEDS_BALANCE',
  'BANK_ALLOCATION_EXCEEDS_TRANSFER',
  'BANK_SETTLEMENT_PENDING',
  'BANK_STATEMENT_INVALID_ENTRY',
] as const;

function locale(lang: 'de' | 'en'): Record<string, string> {
  const file = fileURLToPath(
    new URL(`../../../../../locales/${lang}/errors.json`, import.meta.url),
  );
  return (JSON.parse(readFileSync(file, 'utf8')) as {
    codes: Record<string, string>;
  }).codes;
}

describe('invoice state errors (AUT-2546)', () => {
  it.each([
    [workshopOrderAlreadyInvoiced(), 'WORKSHOP_ORDER_ALREADY_INVOICED'],
    [invoiceNotDraft(), 'INVOICE_NOT_DRAFT'],
    [creditNoteStale(), 'CREDIT_NOTE_STALE'],
  ])('answers 409 with its own code %#', (error, code) => {
    expect(error.getStatus()).toBe(409);
    expect((error.getResponse() as { code: string }).code).toBe(code);
  });

  it('keeps the legacy message that agent proposals map to their reason code', () => {
    expect(workshopOrderAlreadyInvoiced().message).toBe(
      'Workshop order is already invoiced',
    );
  });

  it.each(CODES)('lets %s through the client-safe filter', (code) => {
    expect(CLIENT_SAFE_HTTP_ERROR_CODES.has(code)).toBe(true);
  });

  it.each(CODES)('%s has its own German and English text', (code) => {
    const de = locale('de')[code];
    const en = locale('en')[code];
    expect(de).toBeTruthy();
    expect(en).toBeTruthy();
    expect(de).not.toBe(en);
    expect(de).not.toMatch(/HTTP_4\d\d|^[A-Z_]+$/);
    expect(en).not.toMatch(/HTTP_4\d\d|^[A-Z_]+$/);
  });

  it('says "Fremdwährung nicht zuordenbar" in German for a foreign currency booking', () => {
    expect(locale('de').BANK_FOREIGN_CURRENCY).toContain(
      'Fremdwährung nicht zuordenbar',
    );
  });
});
