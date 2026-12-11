const DEFAULT_PREFIX = 'R-';
const MIN_DIGITS = 2;

type ParsedBin = { prefix: string; number: number; digits: number };

function parseBin(label: string): ParsedBin | null {
  const text = label.trim().toUpperCase();
  let start = text.length;
  while (start > 0 && text[start - 1] >= '0' && text[start - 1] <= '9') {
    start -= 1;
  }
  if (start === text.length) return null;
  const digits = text.slice(start);
  return {
    prefix: text.slice(0, start),
    number: Number(digits),
    digits: digits.length,
  };
}

function dominantPrefix(parsed: readonly ParsedBin[]): string {
  const counts = new Map<string, number>();
  for (const bin of parsed) {
    counts.set(bin.prefix, (counts.get(bin.prefix) ?? 0) + 1);
  }
  let best = DEFAULT_PREFIX;
  let bestCount = 0;
  for (const [prefix, count] of counts) {
    if (count > bestCount) {
      best = prefix;
      bestCount = count;
    }
  }
  return best;
}

/**
 * Next free numbered bin of a rack ("R-01", "R-02", ...). The numbering scheme is taken from the
 * label the user is typing, else from the labels already in use on the rack, else "R-NN".
 */
export function suggestFreeBinLabel(
  usedLabels: readonly (string | null)[],
  typedLabel?: string | null,
): string {
  const parsed = usedLabels
    .map((label) => (label ? parseBin(label) : null))
    .filter((bin): bin is ParsedBin => bin !== null);
  const typed = typedLabel ? parseBin(typedLabel) : null;
  const prefix = typed ? typed.prefix : dominantPrefix(parsed);
  const sameScheme = parsed.filter((bin) => bin.prefix === prefix);
  const taken = new Set(sameScheme.map((bin) => bin.number));
  const known = [typed?.digits ?? 0, ...sameScheme.map((bin) => bin.digits)];
  const digits = Math.max(...known) || MIN_DIGITS;
  let next = 1;
  while (taken.has(next)) next += 1;
  return `${prefix}${String(next).padStart(digits, '0')}`;
}
