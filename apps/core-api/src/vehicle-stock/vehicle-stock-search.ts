import {
  VehicleAcquisitionKind,
  VehiclePurchaseStatus,
  VehicleSaleStatus,
  type Prisma,
  type VehicleInventoryRole,
} from '@prisma/client';
import { escapeLike } from '../common/utils/like-escape.util.js';
import { PLATE_SEPARATORS } from '../vehicle/vehicle-plate.util.js';
import { foldSearchText } from '../search/phonetic.js';
import {
  customerNameTermWhere,
  splitSearchTerms,
} from '../workshop/workshop-customer-name-search.helpers.js';

/**
 * Search of the dealer stock (list, age report, Strg+K): every word may match another field, `%` and `_`
 * are normal characters, accents are ignored in make, model and colour (AUT-3591). The caller limits
 * tenant and site.
 */

const FOLDED_FIELDS = ['make', 'model', 'color'] as const;
type FoldedField = (typeof FOLDED_FIELDS)[number];

/** Distinct make, model and colour values of the searched stock. */
export type StockSearchValues = Array<
  Partial<Record<FoldedField, string | null>>
>;

type StockScope = {
  tenant_id: string;
  site_id: string | { in: string[] };
  inventory_role: { in: VehicleInventoryRole[] };
};

/** Upper bound of distinct make/model/colour rows read for the accent comparison. */
export const STOCK_SEARCH_VALUES_LIMIT = 2000;

/** Only reads when there is something to search for. */
export async function loadStockSearchValues(
  db: { vehicle: Pick<Prisma.TransactionClient['vehicle'], 'findMany'> },
  search: string | undefined,
  scope: StockScope,
): Promise<StockSearchValues> {
  if (!search?.trim()) return [];
  return db.vehicle.findMany({
    where: scope,
    select: { make: true, model: true, color: true },
    distinct: [...FOLDED_FIELDS],
    orderBy: [{ id: 'asc' }],
    take: STOCK_SEARCH_VALUES_LIMIT,
  });
}

/** The purchase drafts of one site: ordered cars, and trade-ins that still have to be booked in. */
export function stockDraftWhere(
  tenantId: string,
  siteId: string,
): Prisma.VehiclePurchaseWhereInput {
  return {
    tenant_id: tenantId,
    site_id: siteId,
    status: VehiclePurchaseStatus.DRAFT,
    // A trade-in draft is the customer's car until its sale is invoiced; from then on it waits to be booked in
    // (AUT-3586), also when the sale was credited and the car was kept.
    AND: [
      {
        OR: [
          { acquisition_kind: VehicleAcquisitionKind.DIRECT },
          {
            acquisition_kind: VehicleAcquisitionKind.TRADE_IN,
            trade_in_sales: {
              some: {
                tenant_id: tenantId,
                status: {
                  in: [VehicleSaleStatus.INVOICED, VehicleSaleStatus.REVERSED],
                },
              },
            },
          },
        ],
      },
    ],
  };
}

/** Drafts keep make, model and colour on the purchase, not on a vehicle. */
export async function loadStockDraftSearchValues(
  db: {
    vehiclePurchase: Pick<
      Prisma.TransactionClient['vehiclePurchase'],
      'findMany'
    >;
  },
  search: string | undefined,
  tenantId: string,
  siteId: string,
): Promise<StockSearchValues> {
  if (!search?.trim()) return [];
  return db.vehiclePurchase.findMany({
    where: stockDraftWhere(tenantId, siteId),
    select: { make: true, model: true, color: true },
    distinct: [...FOLDED_FIELDS],
    orderBy: [{ id: 'asc' }],
    take: STOCK_SEARCH_VALUES_LIMIT,
  });
}

/** Strips whitespace and separators so "E12 5", "e125" and "E12-5" are one key. */
function compactSearchKey(term: string): string {
  return term.replace(PLATE_SEPARATORS, '');
}

function containsText(value: string) {
  return { contains: escapeLike(value), mode: 'insensitive' as const };
}

/** Stored values that match only without accents ("skoda" -> "Škoda"). */
function accentMatches(
  values: StockSearchValues,
  field: FoldedField,
  word: string,
): string[] {
  const folded = foldSearchText(word);
  const plain = word.toLowerCase();
  const matches = values.flatMap((row) => {
    const value = row[field];
    return value &&
      !value.toLowerCase().includes(plain) &&
      foldSearchText(value).includes(folded)
      ? [value]
      : [];
  });
  return folded ? [...new Set(matches)] : [];
}

/**
 * Plate and VIN of one input. Vehicles match the plate through `plate_normalized`; drafts have no such
 * column, so they match the typed text and the compact form on `plate`.
 */
function identifierConditions(input: string, draft: boolean) {
  const compact = compactSearchKey(input);
  const plates = draft
    ? [...new Set([input, compact])]
        .filter(Boolean)
        .map((term) => ({ plate: containsText(term) }))
    : compact
      ? [
          {
            plate_normalized: {
              contains: escapeLike(compact.toUpperCase()),
            },
          },
        ]
      : [];
  return [
    { vin: containsText(input) },
    ...(compact && compact !== input ? [{ vin: containsText(compact) }] : []),
    ...plates,
  ];
}

function wordConditions(
  word: string,
  values: StockSearchValues,
  draft: boolean,
) {
  const year = /^(19|20)\d{2}$/.test(word) ? [{ year: Number(word) }] : [];
  const text = FOLDED_FIELDS.flatMap((field) => {
    const accented = accentMatches(values, field, word);
    return [
      { [field]: containsText(word) },
      ...(accented.length > 0 ? [{ [field]: { in: accented } }] : []),
    ];
  });
  return [...identifierConditions(word, draft), ...text, ...year];
}

/** The make filter of the list: the term as part of the make, `%` and `_` literal, accents ignored. */
export function stockMakeWhere(term: string, values: StockSearchValues) {
  const accented = accentMatches(values, 'make', term);
  return {
    OR: [
      { make: containsText(term) },
      ...(accented.length > 0 ? [{ make: { in: accented } }] : []),
    ],
  };
}

/** The whole input as plate or VIN ("W 123 AB"), or every word in any field. */
function searchConditions(
  search: string,
  values: StockSearchValues,
  draft: boolean,
  wordExtras: (word: string) => object[],
) {
  const words = splitSearchTerms(search).filter((word) =>
    compactSearchKey(word),
  );
  const everyWord = words.map((word) => ({
    OR: [...wordConditions(word, values, draft), ...wordExtras(word)],
  }));
  return [
    ...identifierConditions(search.trim(), draft),
    ...(everyWord.length > 0 ? [{ AND: everyWord }] : []),
  ];
}

/** Stock vehicles are also found by their purchase number and the reserving customer. */
export function stockVehicleSearchWhere(
  search: string | undefined,
  values: StockSearchValues,
): Prisma.VehicleWhereInput {
  if (!search?.trim()) return {};
  return {
    OR: searchConditions(search, values, false, (word) => [
      { purchases: { some: { purchase_number: containsText(word) } } },
      { reserved_for_customer: customerNameTermWhere(word) },
    ]),
  };
}

export function stockDraftSearchWhere(
  search: string | undefined,
  values: StockSearchValues,
): Prisma.VehiclePurchaseWhereInput {
  if (!search?.trim()) return {};
  return {
    OR: searchConditions(search, values, true, (word) => [
      { purchase_number: containsText(word) },
    ]) as Prisma.VehiclePurchaseWhereInput[],
  };
}
