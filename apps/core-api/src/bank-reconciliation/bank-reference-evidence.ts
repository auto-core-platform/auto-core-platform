/** AUT-2937: what a payment purpose names besides the full invoice number. */

const ALIAS_NUMBER =
  /(?<![\p{L}\p{N}])(rechnungsnummer|rechnungsnr|rechnungs|rechnung|rg|re|nr)(?!\p{L})[\s.:#-]*(?:(?:nummer|nr)(?!\p{L})[\s.:#-]*)?(\d{1,6})(?![\p{L}\p{N}])/giu;
// "76/2025", "2025 0076" and "76,50" are another number or an amount; a date may follow.
const NUMBER_CONTINUES = /^(?:[.,]\d|\s*[/-]\s*\d|\s+\d{2,}(?!\d*\.))/u;
// "Nr." after these words numbers something else than an invoice.
const FOREIGN_NUMBER_OWNERS = new Set([
  'angebot',
  'auftrag',
  'auftrags',
  'bestell',
  'bestellung',
  'gutschrift',
  'kd',
  'kunde',
  'kunden',
  'lieferschein',
  'mitglied',
  'police',
  'schaden',
  'vertrag',
  'vertrags',
]);

const wordBefore = (text: string, index: number): string =>
  (
    text
      .slice(0, index)
      .replace(/[\s.\-/:#]+$/u, '')
      .match(/\p{L}+$/u)?.[0] ?? ''
  ).toLowerCase();

/** Running numbers written after "Rechnung", "Re", "Rg" or "Nr."; a number on its own never counts. */
export function shortInvoiceNumbers(reference: string | null): number[] {
  const text = reference ?? '';
  const numbers = [...text.matchAll(ALIAS_NUMBER)].flatMap((match) => {
    const [whole, alias, digits] = match;
    const foreign =
      alias.toLowerCase() === 'nr' &&
      FOREIGN_NUMBER_OWNERS.has(wordBefore(text, match.index));
    const continues = NUMBER_CONTINUES.test(
      text.slice(match.index + whole.length),
    );
    return foreign || continues ? [] : [Number(digits)];
  });
  return [...new Set(numbers)].filter((number) => number > 0);
}

/** "RE-2026-0076" has the running number 76; numbers with one digit group have none. */
export function runningNumber(invoiceNumber: string): number | null {
  const groups = invoiceNumber.match(/\d+/gu) ?? [];
  return groups.length < 2 ? null : Number(groups.at(-1));
}

const boundedMatcher = (pattern: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, 'iu');

/** A normalized plate ("W123UA") also matches "W-123UA" and "W 123 UA". */
export function namesPlate(reference: string, plate: string): boolean {
  if (plate.length < 4 || !/\d/u.test(plate)) return false;
  const runs = plate.match(/\p{L}+|\d+/gu);
  return runs ? boundedMatcher(runs.join('[\\s.-]*')).test(reference) : false;
}

/**
 * The order's own prefix (or "Auftrag") is required: without it "2026-0010" is as likely
 * the invoice RE-2026-0010.
 */
export function namesOrderNumber(reference: string, number: string): boolean {
  const prefix = number.match(/^\p{L}+/u)?.[0] ?? '';
  const digits = number.match(/\d+/gu);
  if (!digits) return false;
  const owner = `(?:${prefix ? `${prefix}|` : ''}auftrag(?:s?[\\s.-]*(?:nummer|nr))?)`;
  return boundedMatcher(`${owner}[\\s.:#/-]*${digits.join('[\\s./-]*')}`).test(
    reference,
  );
}
