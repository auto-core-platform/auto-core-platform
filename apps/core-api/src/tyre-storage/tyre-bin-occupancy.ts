const DEFAULT_PREFIX = 'R-';
const MIN_DIGITS = 2;
const NUMBERED_LABEL = /^(.*?)(\d+)$/;

type ParsedBin = { prefix: string; number: number; digits: number };

function parseBin(label: string): ParsedBin | null {
  const match = NUMBERED_LABEL.exec(label.trim().toUpperCase());
  if (!match) return null;
  return {
    prefix: match[1],
    number: Number(match[2]),
    digits: match[2].length,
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
  const digits = Math.max(
    MIN_DIGITS,
    typed?.digits ?? 0,
    ...sameScheme.map((bin) => bin.digits),
  );
  let next = 1;
  while (taken.has(next)) next += 1;
  return `${prefix}${String(next).padStart(digits, '0')}`;
}
