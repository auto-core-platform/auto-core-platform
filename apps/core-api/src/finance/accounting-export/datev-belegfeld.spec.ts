import { describe, expect, it } from 'vitest';
import {
  DATEV_BELEGFELD_1_MAX_LENGTH,
  toDatevBelegfeld1,
} from './datev-belegfeld.js';

const ALLOWED = /^[A-Za-z0-9$&%*+\-/]{1,36}$/;

describe('toDatevBelegfeld1 (AUT-2900)', () => {
  it('keeps a 36-character number unchanged', () => {
    const number = 'RE-2026/'.padEnd(36, '1');
    expect(toDatevBelegfeld1(number)).toBe(number);
    expect(DATEV_BELEGFELD_1_MAX_LENGTH).toBe(36);
  });

  it.each([37, 60])('shortens a %i-character number to 36', (length) => {
    const number = 'RE-2026/'.padEnd(length, '1');
    const value = toDatevBelegfeld1(number);
    expect(value).toHaveLength(36);
    expect(value).toMatch(ALLOWED);
    expect(value.startsWith(number.slice(0, 27))).toBe(true);
    expect(toDatevBelegfeld1(number)).toBe(value);
  });

  it('rewrites umlauts, ß, accents and other disallowed characters', () => {
    expect(toDatevBelegfeld1('Äö-üß é.1_2 #3')).toBe('Aeoe-uess-e-1-2--3');
    expect(toDatevBelegfeld1('Ö'.normalize('NFD'))).toBe('Oe');
  });

  it('shortens the number from the ticket', () => {
    const value = toDatevBelegfeld1('DE-Größe/2026-0000012345678901234567890');
    expect(value).toMatch(ALLOWED);
    expect(value).toHaveLength(36);
    expect(value.slice(0, 28)).toBe('DE-Groesse/2026-00000123456-');
  });

  it('shortens a number that only grows too long by transliteration', () => {
    const value = toDatevBelegfeld1('ß'.repeat(20));
    expect(value).toHaveLength(36);
    expect(value).toMatch(ALLOWED);
  });

  it('keeps two long numbers with the same beginning distinct', () => {
    const start = 'LIEFERANT-2026-000000000000000000000';
    expect(toDatevBelegfeld1(`${start}-A`)).not.toBe(
      toDatevBelegfeld1(`${start}-B`),
    );
  });

  it('never returns a leading + or -, and never an empty value for a number', () => {
    expect(toDatevBelegfeld1('.+-12')).toBe('12');
    expect(toDatevBelegfeld1('...')).toMatch(/^[0-9A-F]{8}$/);
    expect(toDatevBelegfeld1('')).toBe('');
  });
});
