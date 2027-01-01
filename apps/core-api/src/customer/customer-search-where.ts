import type { Prisma } from '@prisma/client';
import { normalizePlate } from '../vehicle/vehicle-plate.util.js';
import { splitSearchTerms } from '../workshop/workshop-customer-name-search.helpers.js';
import { escapeLike } from '../common/utils/like-escape.util.js';
import { foldSearchText } from '../search/phonetic.js';
import { normalizePhone } from './customer-phone.util.js';

const MIN_PHONE_DIGITS = 4;
const MIN_PLATE_LENGTH = 3;
const MIN_VIN_LENGTH = 6;
const MAX_VIN_LENGTH = 17;
const VIN_FRAGMENT_RE = /^[A-HJ-NPR-Z0-9]+$/i;
const PHONE_INPUT_RE = /^\+?\d[\d\s/().-]*$/;

function textContains(value: string): Prisma.StringFilter {
  return { contains: value, mode: 'insensitive' };
}

/**
 * Every word must appear in the name as typed (case-insensitive), in the folded name (`search_key`: ß→ss, umlauts and
 * accents removed on both sides, trigram indexed) or in the email ("Max Mustermann" in either order;
 * "Groessmann" finds "Größmann"; a spelling typed exactly as stored always matches).
 */
export function nameWhere(search: string): Prisma.CustomerWhereInput {
  const terms = splitSearchTerms(search);
  return {
    AND: terms.map((term) => {
      const folded = foldSearchText(term);
      return {
        OR: [
          { first_name: textContains(term) },
          { last_name: textContains(term) },
          { company_name: textContains(term) },
          ...(folded ? [{ search_key: { contains: escapeLike(folded) } }] : []),
          { email: textContains(term) },
        ],
      };
    }),
  };
}

/** The preferred or a further number (AUT-4905). `digits` comes from `normalizePhone`; further keys have a space on both sides. */
export function customerPhoneDigitsWhere(
  tier: 'exact' | 'prefix' | 'contains',
  digits: string,
): Prisma.CustomerWhereInput {
  const filters = {
    exact: [{ equals: digits }, { contains: ` ${digits} ` }],
    prefix: [{ startsWith: digits }, { contains: ` ${digits}` }],
    contains: [{ contains: digits }, { contains: digits }],
  } satisfies Record<typeof tier, [Prisma.StringFilter, Prisma.StringFilter]>;
  const [preferred, further] = filters[tier];
  return {
    OR: [{ phone_digits: preferred }, { further_phone_digits: further }],
  };
}

/** `+43 664 …`, `0664 …` and `0664…` share one key (`phone_digits`), as in the global search. */
export function phoneWhere(search: string): Prisma.CustomerWhereInput | null {
  if (!PHONE_INPUT_RE.test(search)) return null;
  const digits = normalizePhone(search);
  return digits && digits.length >= MIN_PHONE_DIGITS
    ? customerPhoneDigitsWhere('contains', digits)
    : null;
}

/** Plate (normalized like `plate_normalized`) and VIN conditions on a vehicle row; shared with the invoice list search. */
export function vehicleSearchConditions(
  search: string,
): Prisma.VehicleWhereInput[] {
  const or: Prisma.VehicleWhereInput[] = [];
  const plate = normalizePlate(search);
  if (plate && plate.length >= MIN_PLATE_LENGTH && /\d/.test(plate)) {
    or.push({ plate_normalized: { contains: escapeLike(plate) } });
  }
  const compact = search.replace(/\s+/g, '');
  if (
    compact.length >= MIN_VIN_LENGTH &&
    compact.length <= MAX_VIN_LENGTH &&
    VIN_FRAGMENT_RE.test(compact)
  ) {
    or.push({ vin: textContains(compact) });
  }
  return or;
}

/** Plate or VIN of a vehicle that belongs to the customer's tenant. */
function vehicleWhere(
  tenantId: string,
  search: string,
): Prisma.CustomerWhereInput | null {
  const or = vehicleSearchConditions(search);
  return or.length
    ? { vehicles: { some: { tenant_id: tenantId, OR: or } } }
    : null;
}

/**
 * Search predicate shared by the cursor and the offset customer list: name words, email, phone,
 * plate and VIN of linked vehicles, legacy external ids and searchable custom fields (cursor list). Always scoped to the tenant.
 */
export function buildCustomerSearchWhere(
  tenantId: string,
  search: string,
  legacyEntityIds: string[],
  customSearch: Prisma.CustomerWhereInput[] = [],
): Prisma.CustomerWhereInput {
  const or: Prisma.CustomerWhereInput[] = [nameWhere(search.trim())];
  const phone = phoneWhere(search.trim());
  if (phone) or.push(phone);
  const vehicle = vehicleWhere(tenantId, search.trim());
  if (vehicle) or.push(vehicle);
  if (legacyEntityIds.length) or.push({ id: { in: legacyEntityIds } });
  or.push(...customSearch);
  return { OR: or };
}
