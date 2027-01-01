import { Prisma, VehicleInventoryRole } from '@prisma/client';
import { escapeLike } from '../common/utils/like-escape.util.js';
import { normalizePhone } from '../customer/customer-phone.util.js';
import { customerPhoneDigitsWhere } from '../customer/customer-search-where.js';
import { foldSearchText } from '../search/phonetic.js';
import {
  normalizePlate,
  PLATE_SEPARATORS,
  plateSearchKey,
  unifyDashes,
} from './vehicle-plate.util.js';
import { withIdTieBreak } from '../common/utils/stable-order-by.js';

export interface VehiclePaginationParams {
  page: number;
  pageSize: number;
  skip: number;
  take: number;
}

/** List filter: customer vehicles, dealer stock (USED/NEW/DEMO), both (AUT-1758) or the retired ones (AUT-3642). */
export const VEHICLE_KINDS = [
  'customer',
  'stock',
  'all',
  'decommissioned',
] as const;
export type VehicleKind = (typeof VEHICLE_KINDS)[number];

const STOCK_ROLES = [
  VehicleInventoryRole.USED,
  VehicleInventoryRole.NEW,
  VehicleInventoryRole.DEMO,
];

/**
 * Kind predicate on the role the caller actually sees. The list projection nulls the dealer role of stock parked
 * outside the caller's sites (ruling 48), so `stock` only matches lots on authorized sites and `customer` also
 * takes the stock the caller cannot see (it is listed with `inventory_role: null`).
 * Retired vehicles only show under `decommissioned`.
 */
export function vehicleKindWhere(
  kind: VehicleKind | undefined,
  authorizedSiteIds: readonly string[],
): Prisma.VehicleWhereInput[] {
  if (kind === 'decommissioned') return [{ decommissioned_at: { not: null } }];
  const active: Prisma.VehicleWhereInput = { decommissioned_at: null };
  const sites = [...authorizedSiteIds];
  const stockOnVisibleLot: Prisma.VehicleWhereInput = {
    inventory_role: { in: STOCK_ROLES },
    location_id: { not: null },
    site_id: { in: sites },
  };
  if (kind === 'stock') return [active, stockOnVisibleLot];
  if (kind === 'customer') {
    return [
      active,
      {
        OR: [
          { inventory_role: VehicleInventoryRole.CUSTOMER },
          {
            inventory_role: { in: STOCK_ROLES },
            OR: [
              { location_id: null },
              { site_id: null },
              { site_id: { notIn: sites } },
            ],
          },
        ],
      },
    ];
  }
  return [active];
}

/** Common short forms typed at the counter that are no substring of the stored make. */
const MAKE_SEARCH_ALIASES: Record<string, string> = {
  vw: 'Volkswagen',
  mb: 'Mercedes',
};

/** Bounds the query size: each word adds ~9 bind parameters (twice per request). */
const MAX_SEARCH_WORDS = 5;
/** Shorter input ("MB") would match random letters inside VINs. */
const MIN_VIN_TERM_LENGTH = 3;
const MIN_PHONE_SEARCH_DIGITS = 6;
const PHONE_INPUT_RE = /^(\+|0)[\d\s/().-]*$/;
const MODEL_YEAR_RE = /^(19|20)\d{2}$/;
/** A VIN never contains O, I or Q: typed ones are read as the digits they look like. */
const VIN_LOOKALIKES: Record<string, string> = { O: '0', I: '1', Q: '0' };
const VIN_TYPO_RE = /^(?=.*\d)(?=.*[oiq])[a-z0-9]{6,17}$/i;

export interface VehicleSearchOptions {
  /** Match the owner's phone number; off for roles that may not probe contact data. */
  includePhone?: boolean;
}

/** TECH rows may not be probed by contact data, as in the global customer search. */
export function vehicleSearchOptionsFor(
  role: string | undefined,
): VehicleSearchOptions {
  return { includePhone: role !== undefined && role !== 'TECH' };
}

/** Accents removed, nothing else folded: VIN and engine code are ASCII. */
function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function vinFilters(term: string): Prisma.VehicleWhereInput[] {
  const compact = stripAccents(term)
    .replace(PLATE_SEPARATORS, '')
    .toUpperCase();
  if (compact.length < MIN_VIN_TERM_LENGTH) return [];
  const variants = [compact];
  if (VIN_TYPO_RE.test(compact)) {
    variants.push(compact.replace(/[OIQ]/g, (char) => VIN_LOOKALIKES[char]));
  }
  return variants.map((variant) => ({
    vin_search_key: { contains: escapeLike(variant) },
  }));
}

/**
 * Whether a `LIKE` on a folded key finds everything an `ILIKE` on the typed columns would. Not for a term that may
 * start inside a folded pair ("emotion" in "Bluemotion", stored as "blumotion") or that keeps non-ASCII characters
 * `unaccent` may map differently. An `ILIKE` costs a multiple of a `LIKE`, so it only runs when needed.
 */
function foldedKeyCovers(folded: string): boolean {
  return /^(?!e)[\x20-\x7e]+$/.test(folded);
}

/** Everything one word (or the whole input) may stand for. */
function termFilters(term: string): Prisma.VehicleWhereInput[] {
  const contains = (value: string): Prisma.StringFilter => ({
    contains: escapeLike(value),
    mode: 'insensitive',
  });
  const folded = unifyDashes(foldSearchText(term));
  const typed = !foldedKeyCovers(folded);
  const keyFilter = folded
    ? [{ search_key: { contains: escapeLike(folded) } }]
    : [];
  const plateNormalized = normalizePlate(term);
  const plateKey = plateSearchKey(term);
  const alias = MAKE_SEARCH_ALIASES[folded];
  return [
    ...(plateNormalized
      ? [{ plate_normalized: { contains: escapeLike(plateNormalized) } }]
      : []),
    ...(plateKey
      ? [{ plate_search_key: { contains: escapeLike(plateKey) } }]
      : []),
    ...keyFilter,
    ...(alias ? [{ search_key: { contains: foldSearchText(alias) } }] : []),
    ...(typed ? [{ make: contains(term) }, { model: contains(term) }] : []),
    ...vinFilters(term),
    { engine_code: contains(stripAccents(term)) },
    ...(MODEL_YEAR_RE.test(term) ? [{ year: Number(term) }] : []),
    {
      customer: {
        OR: [
          ...keyFilter,
          ...(typed
            ? [
                { first_name: contains(term) },
                { last_name: contains(term) },
                { company_name: contains(term) },
              ]
            : []),
        ],
      },
    },
  ];
}

function ownerPhoneFilters(search: string): Prisma.VehicleWhereInput[] {
  const digits = PHONE_INPUT_RE.test(search) ? normalizePhone(search) : null;
  return digits && digits.length >= MIN_PHONE_SEARCH_DIGITS
    ? [{ customer: customerPhoneDigitsWhere('contains', digits) }]
    : [];
}

/**
 * `OR` branches of the vehicle search, shared by the vehicle list and Strg+K (AUT-3640). The whole input matches one
 * field, or every word matches some field (AUT-1744: "VW Golf", "Huber 2021").
 */
export function vehicleSearchFilters(
  search: string,
  { includePhone = false }: VehicleSearchOptions = {},
): Prisma.VehicleWhereInput[] {
  // The blocks of a phone number are no search words of their own.
  const isPhone = PHONE_INPUT_RE.test(search.trim());
  const seen = new Set<string>();
  const words = search
    .split(/\s+/)
    .filter((word) => {
      const key = word.toLowerCase();
      if (!word || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_SEARCH_WORDS);
  return [
    ...termFilters(search),
    ...(includePhone ? ownerPhoneFilters(search.trim()) : []),
    ...(words.length > 1 && !isPhone
      ? [{ AND: words.map((word) => ({ OR: termFilters(word) })) }]
      : []),
  ];
}

export class VehicleQueryBuilder {
  static readonly DEFAULT_PAGE = 1;
  static readonly DEFAULT_PAGE_SIZE = 50;
  /** Larger requests are clamped, not rejected (AUT-807): a client that walks pages cannot pull big pages. */
  static readonly MAX_PAGE_SIZE = 50;
  static readonly DEFAULT_SORT_DIRECTION = 'desc' as const;

  static buildWhere(
    tenantId: string,
    search?: string,
    kind?: VehicleKind,
    authorizedSiteIds: readonly string[] = [],
    options: VehicleSearchOptions = {},
  ): Prisma.VehicleWhereInput {
    const kindConditions = vehicleKindWhere(kind, authorizedSiteIds);
    const kindWhere: Prisma.VehicleWhereInput = kindConditions.length
      ? { AND: kindConditions }
      : {};
    if (!search) {
      return { tenant_id: tenantId, ...kindWhere };
    }
    return {
      tenant_id: tenantId,
      ...kindWhere,
      OR: vehicleSearchFilters(search, options),
    };
  }

  static computeOrderBy(
    sortField?: string,
    sortDirection: 'asc' | 'desc' = VehicleQueryBuilder.DEFAULT_SORT_DIRECTION,
  ): Prisma.VehicleOrderByWithRelationInput[] {
    return withIdTieBreak(
      VehicleQueryBuilder.primaryOrderBy(sortField, sortDirection),
    );
  }

  private static primaryOrderBy(
    sortField: string | undefined,
    sortDirection: 'asc' | 'desc',
  ): Prisma.VehicleOrderByWithRelationInput {
    switch (sortField) {
      case 'make':
        return { make: sortDirection };
      case 'model':
        return { model: sortDirection };
      case 'year':
        return { year: sortDirection };
      case 'plate':
        return { plate: sortDirection };
      case 'vin':
        return { vin: sortDirection };
      case 'customer':
        return { customer: { last_name: sortDirection } };
      default:
        return { createdAt: sortDirection };
    }
  }

  static resolvePagination(
    page?: number,
    pageSize?: number,
  ): VehiclePaginationParams {
    const resolvedPage = page && page > 0 ? page : this.DEFAULT_PAGE;
    const requestedSize =
      pageSize && pageSize > 0 ? pageSize : this.DEFAULT_PAGE_SIZE;
    const resolvedPageSize = Math.min(requestedSize, this.MAX_PAGE_SIZE);
    const skip = (resolvedPage - 1) * resolvedPageSize;

    return {
      page: resolvedPage,
      pageSize: resolvedPageSize,
      skip,
      take: resolvedPageSize,
    };
  }
}
