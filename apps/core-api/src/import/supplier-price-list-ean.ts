/** An EAN/GTIN that identifies a part: 8, 12, 13 or 14 digits, not all of them zero. */
const READABLE_EAN = /^(?!0+$)(?:\d{8}|\d{12,14})$/;

/**
 * The row's EAN when it can tell two parts apart, else null. Excel's number notation
 * (4,00612E+12) and placeholders such as 0 repeat across a whole list.
 */
export function readableEan(ean: string | null | undefined): string | null {
  const trimmed = ean?.trim() ?? '';
  return READABLE_EAN.test(trimmed) ? trimmed : null;
}
