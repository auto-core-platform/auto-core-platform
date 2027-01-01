import { createHash } from 'node:crypto';

/**
 * DATEV "Belegfeld 1" (booking batch field 11): at most 36 characters.
 *
 * Source: DATEV Developer Portal, format description "booking batch"
 * (developer.datev.de/de/file-formats/details/datev-format/format-description/booking-batch)
 * and DATEV Hilfe-Center Dok.-Nr. 9211381, which lists the special characters
 * $ & % * + - / for Belegfeld 1/2. Umlauts, spaces and periods are not allowed.
 * The underscore is left out too, because the two sources disagree on it.
 * Read through search excerpts (2026-12-23), not verified against a DATEV import.
 */
export const DATEV_BELEGFELD_1_MAX_LENGTH = 36;
const DISALLOWED = /[^A-Za-z0-9$&%*+\-/]/g;

const GERMAN_TRANSLITERATION: Record<string, string> = {
  ä: 'ae',
  ö: 'oe',
  ü: 'ue',
  Ä: 'Ae',
  Ö: 'Oe',
  Ü: 'Ue',
  ß: 'ss',
  ẞ: 'SS',
};

const HASH_LENGTH = 8;

/** Umlauts as two letters, other letters without their accents. */
export function transliterateForDatev(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[äöüÄÖÜßẞ]/g, (char) => GERMAN_TRANSLITERATION[char])
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
}

/**
 * Rewrites a document number into what Belegfeld 1 accepts. A number that has
 * to be shortened ends in a hash of the full number, so numbers with the same
 * beginning stay distinct and the same number always gives the same value
 * (open-item clearing matches on it). The full number stays in the booking text.
 */
export function toDatevBelegfeld1(documentNumber: string): string {
  const safe = transliterateForDatev(documentNumber)
    .replace(DISALLOWED, '-')
    // A leading + or - reads like a spreadsheet formula (AUT-2277).
    .replace(/^[+-]+/, '');
  const fits = safe.length <= DATEV_BELEGFELD_1_MAX_LENGTH;
  if (fits && (safe !== '' || documentNumber === '')) {
    return safe;
  }
  const hash = createHash('sha256')
    .update(documentNumber)
    .digest('hex')
    .slice(0, HASH_LENGTH)
    .toUpperCase();
  const head = safe.slice(0, DATEV_BELEGFELD_1_MAX_LENGTH - HASH_LENGTH - 1);
  return head === '' ? hash : `${head}-${hash}`;
}
