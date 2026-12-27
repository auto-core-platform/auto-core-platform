import { ImportEntityType } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ImportRowChange, PreviewRow } from './import-row-preview.js';
import type { ImportJobOptions } from './import.types.js';
import type { VendorContact } from './vendor-import.fields.js';
import { mergeVendorContacts } from './vendor-import.merge.js';

type Scope = {
  prisma: PrismaService;
  tenantId: string;
  sourceSystem: string;
  options: ImportJobOptions;
};

type RelationRow = PreviewRow & { normalized: Record<string, unknown> };

export type RelationChanges = Map<number, ImportRowChange[]>;

function stringsOf(rows: RelationRow[], key: string): string[] {
  const values = rows.map((row) => row.normalized[key]);
  return [
    ...new Set(values.filter((v): v is string => typeof v === 'string' && !!v)),
  ];
}

type CustomerLinks = {
  id: string;
  labor_price_group_id: string | null;
  default_bill_to_customer_id: string | null;
};

type Named = {
  id: string;
  company_name: string | null;
  first_name: string;
  last_name: string;
};

function customerName(customer: Named | undefined): string | null {
  if (!customer) return null;
  return (
    customer.company_name ||
    `${customer.first_name} ${customer.last_name}`.trim()
  );
}

/** A payer this file creates has no record yet: it is named by its number. */
function billToChange(
  row: RelationRow,
  current: CustomerLinks,
  options: ImportJobOptions,
  payerIds: Map<string, string>,
  names: Map<string, string | null>,
): ImportRowChange[] {
  const external = row.normalized.bill_to_external_id as string | undefined;
  const before = current.default_bill_to_customer_id;
  if (!external || (options.fill_empty_only && before)) return [];
  const next = payerIds.get(external) ?? '';
  if ([before, current.id].includes(next)) return [];
  const old = names.get(before ?? '') ?? null;
  return [
    {
      field: 'bill_to_external_id',
      old,
      new: names.get(next) ?? external,
    },
  ];
}

/** Price group and bill-to of a customer update, with the rules apply uses. */
async function customerRelations(
  scope: Scope,
  rows: RelationRow[],
  stored: Map<string, CustomerLinks>,
): Promise<RelationChanges> {
  const { prisma, tenantId, options } = scope;
  const codes = stringsOf(rows, 'labor_price_group_code');
  const payers = stringsOf(rows, 'bill_to_external_id');
  if (codes.length === 0 && payers.length === 0) return new Map();

  const currentIds = (pick: (c: CustomerLinks) => string | null) =>
    [...stored.values()].flatMap((c) => pick(c) ?? []);
  const [groups, mappings] = await Promise.all([
    codes.length
      ? prisma.laborPriceGroup.findMany({
          where: {
            tenant_id: tenantId,
            OR: [
              { code: { in: codes } },
              { id: { in: currentIds((c) => c.labor_price_group_id) } },
            ],
          },
          select: { id: true, code: true },
        })
      : [],
    payers.length
      ? prisma.externalIdMapping.findMany({
          where: {
            tenant_id: tenantId,
            entity_type: ImportEntityType.CUSTOMER,
            source_system: scope.sourceSystem,
            external_id: { in: payers },
          },
          select: { external_id: true, entity_id: true },
        })
      : [],
  ]);
  const payerIds = new Map(mappings.map((m) => [m.external_id, m.entity_id]));
  const customers: Named[] = payers.length
    ? await prisma.customer.findMany({
        where: {
          tenant_id: tenantId,
          id: {
            in: [
              ...payerIds.values(),
              ...currentIds((c) => c.default_bill_to_customer_id),
            ],
          },
        },
        select: {
          id: true,
          company_name: true,
          first_name: true,
          last_name: true,
        },
      })
    : [];
  const names = new Map(customers.map((c) => [c.id, customerName(c)]));
  const groupIds = new Map(groups.map((g) => [g.code, g.id]));
  const groupCodes = new Map(groups.map((g) => [g.id, g.code]));

  const priceGroup = (row: RelationRow, current: CustomerLinks) => {
    const code = row.normalized.labor_price_group_code as string | undefined;
    const next = code ? groupIds.get(code) : undefined;
    const before = current.labor_price_group_id;
    if (!next || next === before || (options.fill_empty_only && before)) {
      return [];
    }
    const old = before ? (groupCodes.get(before) ?? null) : null;
    return [{ field: 'labor_price_group_code', old, new: code! }];
  };
  const billTo = (row: RelationRow, current: CustomerLinks) =>
    billToChange(row, current, options, payerIds, names);
  return new Map(
    rows.flatMap((row) => {
      const current = stored.get(row.entity_id ?? '');
      return current
        ? [
            [
              row.row_no,
              [...priceGroup(row, current), ...billTo(row, current)],
            ] as const,
          ]
        : [];
    }),
  );
}

type VendorLinks = {
  id: string;
  contacts?: unknown;
  supportedBrands?: Array<{ id: number; name: string }>;
};

function contactText(contact: VendorContact | undefined): string | null {
  if (!contact) return null;
  return [contact.name, contact.role, contact.phone, contact.email]
    .filter(Boolean)
    .join(', ');
}

function brandIdsOf(row: RelationRow): number[] {
  const ids = row.normalized.brand_ids;
  return Array.isArray(ids)
    ? ids.filter((id): id is number => typeof id === 'number')
    : [];
}

function contactChange(
  row: RelationRow,
  current: VendorLinks,
  fillEmptyOnly: boolean,
): ImportRowChange[] {
  const contact = row.normalized.contact as VendorContact | null | undefined;
  const merged = mergeVendorContacts(current.contacts, contact, fillEmptyOnly);
  if (!merged || !contact) return [];
  const named = (list: VendorContact[]) =>
    list.find(
      (entry) =>
        entry.name.trim().toLowerCase() === contact.name.trim().toLowerCase(),
    );
  const before = Array.isArray(current.contacts)
    ? (current.contacts as VendorContact[])
    : [];
  return [
    {
      field: 'contact',
      old: contactText(named(before)),
      new: contactText(named(merged)),
    },
  ];
}

/** Brands (replaced as a set) and the merged contact of a supplier update. */
async function vendorRelations(
  scope: Scope,
  rows: RelationRow[],
  stored: Map<string, VendorLinks>,
): Promise<RelationChanges> {
  const fillEmptyOnly = scope.options.fill_empty_only === true;
  const ids = [...new Set(rows.flatMap(brandIdsOf))];
  const brands = ids.length
    ? await scope.prisma.brand.findMany({
        where: { tenant_id: scope.tenantId, id: { in: ids } },
        select: { id: true, name: true },
      })
    : [];
  const brandNames = new Map(brands.map((b) => [b.id, b.name]));
  const listed = (names: string[]) => names.sort().join(', ') || null;

  const brandChange = (row: RelationRow, current: VendorLinks) => {
    const next = brandIdsOf(row);
    const before = current.supportedBrands ?? [];
    if (next.length === 0 || (fillEmptyOnly && before.length > 0)) return [];
    const old = listed(before.map((b) => b.name));
    const planned = listed(next.flatMap((id) => brandNames.get(id) ?? []));
    return old === planned
      ? []
      : [{ field: 'supported_brands', old, new: planned }];
  };
  return new Map(
    rows.flatMap((row) => {
      const current = stored.get(row.entity_id ?? '');
      return current
        ? [
            [
              row.row_no,
              [
                ...brandChange(row, current),
                ...contactChange(row, current, fillEmptyOnly),
              ],
            ] as const,
          ]
        : [];
    }),
  );
}

/** Changes of linked records, which are not plain columns of the updated row. */
export async function relationChanges(
  scope: Scope,
  entityType: ImportEntityType,
  rows: RelationRow[],
  stored: Map<string, object>,
): Promise<RelationChanges> {
  if (entityType === ImportEntityType.CUSTOMER) {
    return customerRelations(scope, rows, stored as Map<string, CustomerLinks>);
  }
  if (entityType === ImportEntityType.VENDOR) {
    return vendorRelations(scope, rows, stored as Map<string, VendorLinks>);
  }
  return new Map();
}
