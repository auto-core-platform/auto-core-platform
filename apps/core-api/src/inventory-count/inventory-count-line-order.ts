const NATURAL = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Walking order of a count: bin code (natural, A2 before A10), then part number, then id for a stable tie. */
export function compareCountLineOrder(
  left: { binCode: string; sku: string; id: string },
  right: { binCode: string; sku: string; id: string },
): number {
  return (
    NATURAL.compare(left.binCode, right.binCode) ||
    // Codes are case-sensitive and only unique per site: keep 'a01' and 'A01' in separate runs.
    (left.binCode < right.binCode
      ? -1
      : left.binCode > right.binCode
        ? 1
        : 0) ||
    NATURAL.compare(left.sku, right.sku) ||
    (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  );
}
