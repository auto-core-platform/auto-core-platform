const NATURAL = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Walking order of a count: bin code (natural, A2 before A10), then part number, then id for a stable tie. */
export function compareCountLineOrder(
  left: { binCode: string; sku: string; id: string },
  right: { binCode: string; sku: string; id: string },
): number {
  return (
    NATURAL.compare(left.binCode, right.binCode) ||
    NATURAL.compare(left.sku, right.sku) ||
    (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  );
}
