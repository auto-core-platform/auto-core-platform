import type { AccountingExportAllocationRules } from './accounting-export-allocation-rules.js';
import type { AccountingExportCandidate } from './accounting-export.types.js';
import { toDatevBelegfeld1, transliterateForDatev } from './datev-belegfeld.js';

type TextRule = AccountingExportAllocationRules['textRule'];

/** One character the file cannot carry, rewritten like in Belegfeld 1. */
function rewriteCharacter(character: string, fits: TextRule): string {
  const isWritable = (text: string) => fits(`x${text}`);
  return isWritable(character)
    ? character
    : transliterateForDatev(character)
        .split('')
        .map((unit) => (isWritable(unit) ? unit : '-'))
        .join('');
}

/** A text the file can carry stays as it is. A leading = + - @ reads like a formula and is dropped (AUT-2277). */
function toWritableText(text: string, fits: TextRule): string {
  return fits(text)
    ? text
    : [...text.normalize('NFC')]
        .map((character) => rewriteCharacter(character, fits))
        .join('')
        .replace(/^[\s=+\-@]+/, '');
}

/**
 * AUT-4884: a supplier's number is given from outside, so it never blocks the period. Characters the file cannot
 * carry are rewritten in the rows only; the document keeps its number, and the preview names both.
 */
export function withWritableSupplierNumber(
  candidate: AccountingExportCandidate,
  { textRule }: Pick<AccountingExportAllocationRules, 'textRule'>,
): AccountingExportCandidate {
  const writableNumber = (number: string) =>
    toWritableText(number, textRule) || toDatevBelegfeld1(number);
  const rows = candidate.rows.map((row) => {
    const documentNumber = writableNumber(row.documentNumber);
    return {
      ...row,
      documentNumber,
      // A text cut within a long number can lose every character of it.
      bookingText:
        toWritableText(
          row.bookingText.replace(row.documentNumber, () => documentNumber),
          textRule,
        ) || documentNumber.slice(0, 60),
      ...(row.originalInvoiceNumber
        ? { originalInvoiceNumber: writableNumber(row.originalInvoiceNumber) }
        : {}),
    };
  });
  const isRewritten = rows.some(
    (row, index) => row.documentNumber !== candidate.rows[index].documentNumber,
  );
  return {
    ...candidate,
    rows,
    ...(isRewritten ? { numberInFile: rows[0].documentNumber } : {}),
  };
}
