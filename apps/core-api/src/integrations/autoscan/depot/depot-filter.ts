import type { Prisma } from '@prisma/client';
import { parseTyreSetResolveInput } from '../../../tyre-storage/tyre-set-resolve.parser.js';
import { normalizePlate } from '../../../vehicle/vehicle-plate.util.js';

const insensitive = (value: string) =>
  ({ equals: value, mode: 'insensitive' }) as const;

/**
 * `OR` conditions for `GetDepotOrders.Filter` (ADR-0044 section 9): set number, licence plate, VIN, customer name
 * and, when `tyre_qr_scan_enabled` is on, a label (URL, UUID or 8-character code). Numbers never depend on the flag.
 */
export function buildDepotFilter(
  filter: string,
  labelLookup: boolean,
): Prisma.TyreSetWhereInput[] {
  const conditions: Prisma.TyreSetWhereInput[] = [
    { number: insensitive(filter) },
    { vehicle: { vin: insensitive(filter) } },
  ];
  const plate = normalizePlate(filter);
  if (plate) {
    conditions.push({ vehicle: { plate_normalized: plate } });
  }
  const tokens = filter.split(/\s+/).filter((token) => token.length > 0);
  conditions.push({
    AND: tokens.map((token) => ({
      customer: {
        OR: [
          { first_name: { contains: token, mode: 'insensitive' as const } },
          { last_name: { contains: token, mode: 'insensitive' as const } },
          { company_name: { contains: token, mode: 'insensitive' as const } },
        ],
      },
    })),
  });
  const label = labelLookup ? parseTyreSetResolveInput(filter) : null;
  // Set numbers are matched exactly above, independent of the label flag.
  if (label && label.kind !== 'number') {
    conditions.push(
      label.kind === 'id'
        ? { id: label.id }
        : { id: { startsWith: label.prefix } },
    );
  }
  return conditions;
}
