import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { customerNameWithContact } from '../common/format/customer-name.js';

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

/** Comparison key of a bin: "Z-1", "z-01" and "Z-01" are the same place. */
export function binKey(label: string | null | undefined): string {
  return (label ?? '')
    .trim()
    .toUpperCase()
    .replace(/(?<!\d)0+(?=\d)/g, '');
}

/** Stored spellings of the same bin as `label`. */
export function sameBinLabels(
  usedLabels: readonly (string | null)[],
  label: string,
): string[] {
  const key = binKey(label);
  return usedLabels.filter(
    (used): used is string => used !== null && binKey(used) === key,
  );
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

export type BinPlacement = {
  tenantId: string;
  siteId: string;
  locationId: string | null | undefined;
  binLabel: string | null | undefined;
  /** The set being placed never occupies its own bin. */
  setId?: string;
  confirmed: boolean | undefined;
  canReadCustomer: boolean;
};

/**
 * Re-checks the bin inside the write transaction. The advisory lock makes a second
 * save into the same bin wait until the first has committed, so it sees that set.
 */
export async function assertBinFree(
  tx: Prisma.TransactionClient,
  placement: BinPlacement,
): Promise<void> {
  const { tenantId, siteId, locationId, binLabel, setId } = placement;
  if (!locationId || !binLabel) return;
  const lock = `tyre_bin:${tenantId}:${siteId}:${locationId}:${binKey(binLabel)}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}::text, 0))`;
  if (placement.confirmed) return;
  const inRack = {
    tenant_id: tenantId,
    site_id: siteId,
    location_id: locationId,
    status: 'IN_STORAGE' as const,
    ...(setId ? { id: { not: setId } } : {}),
  };
  const used = await tx.tyreSet.findMany({
    where: { ...inRack, bin_label: { not: null } },
    select: { bin_label: true },
    distinct: ['bin_label'],
    take: 1000,
  });
  const labels = used.map((row) => row.bin_label);
  const taken = sameBinLabels(labels, binLabel);
  if (taken.length === 0) return;
  const occupant = await tx.tyreSet.findFirst({
    where: { ...inRack, bin_label: { in: taken } },
    select: {
      number: true,
      customer: {
        select: {
          type: true,
          first_name: true,
          last_name: true,
          company_name: true,
        },
      },
    },
    orderBy: { number: 'asc' },
  });
  if (!occupant) return;
  const name = placement.canReadCustomer
    ? customerNameWithContact(occupant.customer)
    : '';
  throw new ConflictException({
    code: 'TYRE_BIN_OCCUPIED',
    params: {
      bin: binLabel,
      occupant: name || occupant.number,
      freeBin: suggestFreeBinLabel(labels, binLabel),
    },
  });
}
