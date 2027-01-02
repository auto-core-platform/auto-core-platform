import { describe, expect, it } from 'vitest';
import {
  normalizeOpenItemDocType,
  parseOpenItemCents,
  parseOpenItemDay,
  parseOpenItemHold,
} from './legacy-open-item-values.js';

describe('open item cell readers (AUT-2967)', () => {
  it.each([
    ['1.234,56', 123456n],
    ['1234,56', 123456n],
    ['1234.56', 123456n],
    ['1.234.567,00', 123456700n],
    ['-1.234,5', -123450n],
    ['0,05', 5n],
    ['1234', 123400n],
  ])('reads the amount %s', (raw, cents) => {
    expect(parseOpenItemCents(raw)).toBe(cents);
  });

  it.each([
    '1.234',
    '12.500',
    '1,234',
    '1,234.56',
    '12.34,56',
    '1.23,00',
    '01,00',
    '1234.5',
    '+1,00',
    '€ 1,00',
    '',
  ])('never converts the unclear amount "%s"', (raw) => {
    expect(parseOpenItemCents(raw)).toBeNull();
  });

  it('reads German and ISO days and rejects impossible ones', () => {
    expect(parseOpenItemDay('05.12.2026')).toBe('2026-12-05');
    expect(parseOpenItemDay('5.1.2026')).toBe('2026-01-05');
    expect(parseOpenItemDay('2026-12-05')).toBe('2026-12-05');
    expect(parseOpenItemDay('31.02.2026')).toBeNull();
    expect(parseOpenItemDay('05.12.26')).toBeNull();
    expect(parseOpenItemDay('12/05/2026')).toBeNull();
  });

  it('maps German document type words and keeps other input', () => {
    expect(
      ['Rechnung', 'GUTSCHRIFT', 'Zahlung', 'Rückzahlung', 'Mahngebühr'].map(
        normalizeOpenItemDocType,
      ),
    ).toEqual([
      'INVOICE',
      'CREDIT_MEMO',
      'PAYMENT',
      'REFUND',
      'REMINDER_FEE',
    ]);
    expect(normalizeOpenItemDocType('INVOICE')).toBe('INVOICE');
    expect(normalizeOpenItemDocType('Storno')).toBe('Storno');
  });

  it('treats a blank hold as no and rejects other words', () => {
    expect(
      ['', 'false', 'Nein', 'true', 'Ja'].map(parseOpenItemHold),
    ).toEqual([false, false, false, true, true]);
    expect(parseOpenItemHold('x')).toBeNull();
  });
});
