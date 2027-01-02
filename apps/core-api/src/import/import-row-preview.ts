import { ImportEntityType, ImportRowAction } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  customerPhones,
  REVEAL_CUSTOMER_PHONES,
  toPhoneColumns,
} from '../customer/customer-phones.js';
import {
  buildCustomerUpdateData,
  type CustomerSnapshotFields,
} from './customer-import.apply.js';
import { importedPhoneChanges } from './customer-import.phones.js';
import { mergeCustomFieldValuesForUpdate } from './import-custom-fields.util.js';
import { isSameImportUnit } from './import-german-values.js';
import { relationChanges } from './import-row-preview-relations.js';
import { assignImportUpdateFields } from './import-update-data.util.js';
import type { ImportJobOptions } from './import.types.js';
import { buildCoreSpecs } from './part-import.apply.js';
import { knownVehicleYear } from '../vehicle/vehicle-incomplete.util.js';
import { buildVehicleUpdateData } from './vehicle-import-apply.row.js';

export type ImportRowPreviewValue = string | number | boolean | null;

export type ImportRowChange = {
  field: string;
  old: ImportRowPreviewValue;
  new: ImportRowPreviewValue;
};

export type ImportRowPreview = {
  record_label: string | null;
  changes: ImportRowChange[];
};

export type PreviewRow = {
  row_no: number;
  action: ImportRowAction;
  entity_id: string | null;
  normalized: Record<string, unknown> | null;
};

type PreviewJob = {
  entity_type: ImportEntityType;
  source_system: string;
  options: ImportJobOptions;
};

type Stored = Record<string, unknown> & { id: string | number };
type Lookup = Map<string, Stored>;

function byId(records: ReadonlyArray<object>): Lookup {
  return new Map(
    (records as Stored[]).map((record) => [String(record.id), record]),
  );
}

function idsOf(rows: PreviewRow[], key: string): string[] {
  const ids = rows.map((row) => row.normalized?.[key]);
  return [...new Set(ids.filter((id): id is string => typeof id === 'string'))];
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value).trim()
    : '';
}

function firstText(...values: unknown[]): string {
  return values.map(text).find((value) => value !== '') ?? '';
}

/** "Name · identifier" from whatever the planned row (and its linked records) carries. */
function labelOf(source: Record<string, unknown>): string | null {
  const person = [source.first_name, source.last_name].map(text).join(' ');
  const vehicle = [source.make, source.model].map(text).join(' ');
  const name = firstText(
    source.company_name,
    person,
    source.name,
    source.label,
    source.title,
    source.description,
    vehicle,
    source.email,
  );
  const identifier = firstText(
    source.plate,
    source.sku,
    source.supplier_article_no,
    source.code,
    source.doc_no,
    source.original_order_no,
    source.vin,
    source.location_code,
  );
  return [name, identifier].filter(Boolean).join(' · ') || null;
}

type Linked = { parts: Lookup; vehicles: Lookup; customers: Lookup };

async function loadLinked(
  prisma: PrismaService,
  tenantId: string,
  rows: PreviewRow[],
): Promise<Linked> {
  const where = (ids: string[]) => ({ tenant_id: tenantId, id: { in: ids } });
  const partIds = idsOf(rows, 'part_id');
  const vehicleIds = idsOf(rows, 'vehicle_id');
  const customerIds = idsOf(rows, 'customer_id');
  const [parts, vehicles, customers] = await Promise.all([
    partIds.length
      ? prisma.catalogItem.findMany({
          where: where(partIds),
          select: { id: true, sku: true, name: true },
        })
      : [],
    vehicleIds.length
      ? prisma.vehicle.findMany({
          where: where(vehicleIds),
          select: { id: true, plate: true, vin: true, make: true, model: true },
        })
      : [],
    customerIds.length
      ? prisma.customer.findMany({
          where: where(customerIds),
          select: {
            id: true,
            company_name: true,
            first_name: true,
            last_name: true,
          },
        })
      : [],
  ]);
  return {
    parts: byId(parts),
    vehicles: byId(vehicles),
    customers: byId(customers),
  };
}

function recordLabel(row: PreviewRow, linked: Linked): string | null {
  const normalized = row.normalized;
  if (!normalized) return null;
  return labelOf({
    ...normalized,
    ...linked.parts.get(text(normalized.part_id)),
    ...linked.vehicles.get(text(normalized.vehicle_id)),
    ...linked.customers.get(text(normalized.customer_id)),
  });
}

/** Stored and planned values in one comparable form: days, plain numbers, blank as null. */
function comparable(value: unknown): ImportRowPreviewValue {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    return 'toNumber' in value
      ? (value as { toNumber(): number }).toNumber()
      : JSON.stringify(value);
  }
  return value as ImportRowPreviewValue;
}

function isSameValue(
  old: ImportRowPreviewValue,
  next: ImportRowPreviewValue,
): boolean {
  if (typeof old === 'number' || typeof next === 'number') {
    return old !== null && next !== null && Number(old) === Number(next);
  }
  return old === next;
}

function diff(
  stored: Record<string, unknown>,
  writes: Record<string, unknown>,
): ImportRowChange[] {
  return Object.entries(writes).flatMap(([field, value]) => {
    const old = comparable(stored[field]);
    const next = comparable(value);
    return isSameValue(old, next) ? [] : [{ field, old, new: next }];
  });
}

/** Write set of a plain update: the same blank and fill-empty rules as apply. */
function plannedWrites(
  stored: Record<string, unknown>,
  normalized: Record<string, unknown>,
  fields: readonly string[],
  options: ImportJobOptions,
): Record<string, unknown> {
  return assignImportUpdateFields(
    stored,
    fields.map((field) => [field, normalized[field]] as const),
    options,
  );
}

function customFieldChanges(
  stored: Stored,
  normalized: Record<string, unknown>,
  options: ImportJobOptions,
): ImportRowChange[] {
  const incoming = normalized.custom_fields as
    Record<string, unknown> | undefined;
  if (!incoming) return [];
  const before = (stored.custom_fields ?? {}) as Record<string, unknown>;
  const after = mergeCustomFieldValuesForUpdate(
    before,
    incoming,
    options.fill_empty_only === true,
  );
  return diff(before, after).map((change) => ({
    ...change,
    field: `custom_fields.${change.field}`,
  }));
}

type Planner = (
  stored: Stored,
  normalized: Record<string, unknown>,
  options: ImportJobOptions,
) => ImportRowChange[];

type ChangeSource = {
  load: (
    prisma: PrismaService,
    where: { tenant_id: string; id: { in: string[] } },
  ) => Promise<ReadonlyArray<object>>;
  plan: Planner;
};

function fieldSource(
  load: ChangeSource['load'],
  fields: readonly string[],
): ChangeSource {
  return {
    load,
    plan: (stored, normalized, options) =>
      diff(stored, plannedWrites(stored, normalized, fields, options)),
  };
}

const planCustomer: Planner = (stored, normalized, options) => {
  const customer = stored as unknown as CustomerSnapshotFields;
  const writes: Record<string, unknown> = {
    ...buildCustomerUpdateData(customer, normalized, options),
  };
  // A derived column, not a value of the file.
  delete writes.contact_email_ok;
  // The phone columns are listed per column of the file instead.
  for (const column of Object.keys(toPhoneColumns([]))) {
    delete writes[column];
  }
  return [
    ...diff(stored, writes),
    ...importedPhoneChanges(customerPhones(customer), normalized, options),
    ...customFieldChanges(stored, normalized, options),
  ];
};

const planVehicle: Planner = (stored, normalized, options) => [
  // A stored unknown year is shown as empty, not as 0.
  ...diff(
    { ...stored, year: knownVehicleYear(stored.year as number) },
    {
      ...buildVehicleUpdateData(
        stored as unknown as Parameters<typeof buildVehicleUpdateData>[0],
        normalized,
        options,
      ),
    },
  ),
  ...customFieldChanges(stored, normalized, options),
];

const VENDOR_FIELDS = [
  'name',
  'account_number',
  'email',
  'address_street',
  'address_zip',
  'address_city',
  'address_country',
  'phone',
  'own_customer_number',
  'vat_id',
  'iban',
  'bic',
  'payment_term_days',
  'skonto_days',
  'skonto_percent',
];

const planVendor: Planner = (stored, normalized, options) => {
  const writes = plannedWrites(stored, normalized, VENDOR_FIELDS, options);
  // An import never replaces a stored IBAN.
  if (stored.iban) delete writes.iban;
  return diff(stored, writes);
};

const PART_FIELDS = [
  'name',
  'unit',
  'cost_price',
  'retail_price',
  'ean',
  'brand_id',
  'revenue_group_id',
];

/** Deposit fields live in `specs`; apply's own builder decides whether they are written. */
function coreChanges(
  stored: Stored,
  normalized: Record<string, unknown>,
  options: ImportJobOptions,
): ImportRowChange[] {
  const specs = buildCoreSpecs(
    stored.specs as Parameters<typeof buildCoreSpecs>[0],
    normalized,
    options.fill_empty_only === true,
  ) as Record<string, unknown> | undefined;
  if (!specs) return [];
  const before = {
    is_core_part: false,
    core_charge_net: 0,
    ...(stored.specs as Record<string, unknown> | null),
  };
  return diff(before, {
    core_charge_net: specs.core_charge_net,
    is_core_part: specs.is_core_part,
  });
}

const planPart: Planner = (stored, normalized, options) => {
  const writes = plannedWrites(stored, normalized, PART_FIELDS, options);
  if (
    typeof writes.unit === 'string' &&
    isSameImportUnit(text(stored.unit), writes.unit)
  ) {
    delete writes.unit;
  }
  return [...diff(stored, writes), ...coreChanges(stored, normalized, options)];
};

const LABOR_FIELDS = [
  'code',
  'description',
  'standard_aw',
  'hourly_rate',
  'internal_cost',
  'fixed_price_net',
  'category_id',
];

const planLaborOperation: Planner = (stored, normalized, options) => {
  // A make-scoped operation keeps its code.
  const fields = normalized.make
    ? LABOR_FIELDS.filter((field) => field !== 'code')
    : LABOR_FIELDS;
  return diff(stored, plannedWrites(stored, normalized, fields, options));
};

const planDueDate: Planner = (stored, normalized, options) =>
  diff(
    stored,
    plannedWrites(
      stored,
      { ...normalized, body: normalized.notes },
      ['due_date', 'due_mileage', 'body'],
      options,
    ),
  );

const planNotice: Planner = (stored, normalized, options) => {
  // A notice planned on an order keeps its title.
  const fields = stored.resolved_workshop_order_id
    ? ['body', 'due_date', 'due_mileage']
    : ['title', 'body', 'due_date', 'due_mileage'];
  const writes = plannedWrites(stored, normalized, fields, options);
  if (normalized.status && normalized.status !== 'OPEN') {
    writes.status = normalized.status;
  }
  return diff(stored, writes);
};

const notices: ChangeSource['load'] = (prisma, where) =>
  prisma.vehicleNotice.findMany({ where });

/** Package version and item updates replace every column, blank cells included. */
const PACKAGE_VERSION_COLUMNS = {
  valid_from: 'valid_from',
  valid_to: 'valid_to',
  fixed_price_net: 'fixed_price_net',
  fit_make: 'make',
  fit_model: 'fit_model',
  fit_year_from: 'fit_year_from',
  fit_year_to: 'fit_year_to',
} as const;

const planPackage: Planner = (stored, normalized, options) => {
  if (normalized.kind === 'ITEM') {
    return diff(stored, {
      quantity: normalized.quantity,
      unit_price: normalized.unit_price ?? null,
      description: normalized.description ?? null,
    });
  }
  const version = Object.fromEntries(
    Object.entries(PACKAGE_VERSION_COLUMNS).map(([column, key]) => [
      column,
      normalized[key] ?? null,
    ]),
  );
  const parent = stored.package as Record<string, unknown>;
  return [
    ...diff(stored, version),
    ...diff(
      parent,
      plannedWrites(
        parent,
        normalized,
        ['name', 'description', 'is_active'],
        options,
      ),
    ),
  ];
};

const CHANGE_SOURCES: Partial<Record<ImportEntityType, ChangeSource>> = {
  [ImportEntityType.CUSTOMER]: {
    load: (prisma, where) =>
      prisma.customer.findMany({ where, omit: REVEAL_CUSTOMER_PHONES }),
    plan: planCustomer,
  },
  [ImportEntityType.VEHICLE]: {
    load: (prisma, where) => prisma.vehicle.findMany({ where }),
    plan: planVehicle,
  },
  [ImportEntityType.VENDOR]: {
    load: (prisma, where) =>
      prisma.vendor.findMany({
        where,
        include: { supportedBrands: { select: { id: true, name: true } } },
      }),
    plan: planVendor,
  },
  [ImportEntityType.PART]: {
    load: (prisma, where) => prisma.catalogItem.findMany({ where }),
    plan: planPart,
  },
  [ImportEntityType.LABOR_OPERATION]: {
    load: (prisma, where) => prisma.laborOperation.findMany({ where }),
    plan: planLaborOperation,
  },
  [ImportEntityType.LABOR_PRICE_GROUP]: fieldSource(
    (prisma, where) => prisma.laborPriceGroup.findMany({ where }),
    ['name', 'hourly_rate', 'is_active'],
  ),
  [ImportEntityType.LABOR_STANDARD_TIME]: fieldSource(
    (prisma, where) => prisma.laborFitment.findMany({ where }),
    ['standard_aw'],
  ),
  [ImportEntityType.VEHICLE_PARTY]: fieldSource(
    (prisma, where) => prisma.vehicleParty.findMany({ where }),
    ['valid_from', 'valid_to', 'notes'],
  ),
  [ImportEntityType.VEHICLE_DUE_DATE]: { load: notices, plan: planDueDate },
  [ImportEntityType.VEHICLE_NOTICE]: { load: notices, plan: planNotice },
  [ImportEntityType.LABOR_PACKAGE]: {
    load: async (prisma, where) => [
      ...(await prisma.laborPackageVersion.findMany({
        where,
        include: { package: true },
      })),
      ...(await prisma.laborPackageItem.findMany({ where })),
    ],
    plan: planPackage,
  },
};

/** Supplier price list, opening stock, stock limit and part history rows already carry the old values. */
function changesFromRow(
  entityType: ImportEntityType,
  normalized: Record<string, unknown>,
): ImportRowChange[] | null {
  if (entityType === ImportEntityType.STOCK_OPENING_BALANCE) {
    return diff(
      { quantity: normalized.existing_quantity },
      { quantity: normalized.quantity },
    );
  }
  if (entityType === ImportEntityType.PART_SITE_SETTING) {
    return diff(
      {
        min_stock: normalized.existing_min_stock,
        refill_to: normalized.existing_refill_to,
      },
      { min_stock: normalized.min_stock, refill_to: normalized.refill_to },
    );
  }
  if (entityType === ImportEntityType.PART_SITE_HISTORY) {
    return diff(
      {
        last_issue_date: normalized.existing_last_issue_date,
        last_receipt_date: normalized.existing_last_receipt_date,
        first_receipt_date: normalized.existing_first_receipt_date,
      },
      {
        last_issue_date: normalized.last_issue_date,
        last_receipt_date: normalized.last_receipt_date,
        first_receipt_date: normalized.first_receipt_date,
      },
    );
  }
  if (entityType === ImportEntityType.PART_SITE_MONTHLY_QUANTITY) {
    return diff(
      { quantity: normalized.existing_quantity },
      { quantity: normalized.quantity },
    );
  }
  if (entityType !== ImportEntityType.SUPPLIER_PRICE_LIST) return null;
  // Another supplier's offer never changes the part price.
  if (normalized.price_scope === 'SUPPLIER_ONLY') return [];
  const prices = [
    ['cost_price', 'old_cost_price'],
    ['retail_price', 'old_retail_price'],
  ];
  return prices.flatMap(([field, oldKey]) =>
    comparable(normalized[field]) === null
      ? []
      : diff({ [field]: normalized[oldKey] }, { [field]: normalized[field] }),
  );
}

async function updateChanges(
  prisma: PrismaService,
  tenantId: string,
  job: PreviewJob,
  rows: PreviewRow[],
): Promise<Map<number, ImportRowChange[]>> {
  const { entity_type: entityType, options } = job;
  const updates = rows.filter(
    (row): row is PreviewRow & { normalized: Record<string, unknown> } =>
      row.action === ImportRowAction.UPDATE && row.normalized !== null,
  );
  const source = CHANGE_SOURCES[entityType];
  const ids = updates.flatMap((row) => (row.entity_id ? [row.entity_id] : []));
  const stored: Lookup =
    source && ids.length
      ? byId(
          await source.load(prisma, { tenant_id: tenantId, id: { in: ids } }),
        )
      : new Map<string, Stored>();
  const relations = await relationChanges(
    { prisma, tenantId, sourceSystem: job.source_system, options },
    entityType,
    updates,
    stored,
  );
  return new Map(
    updates.map((row) => {
      const normalized = row.normalized;
      const record = stored.get(row.entity_id ?? '');
      const changes =
        changesFromRow(entityType, normalized) ??
        (source && record ? source.plan(record, normalized, options) : []);
      return [row.row_no, [...changes, ...(relations.get(row.row_no) ?? [])]];
    }),
  );
}

/** Ids that a change shows as the name of the linked record. */
const NAMED_FIELDS = {
  brand_id: (prisma: PrismaService, tenantId: string, ids: number[]) =>
    prisma.brand.findMany({
      where: { tenant_id: tenantId, id: { in: ids } },
      select: { id: true, name: true },
    }),
  revenue_group_id: (prisma: PrismaService, tenantId: string, ids: number[]) =>
    prisma.revenueGroup.findMany({
      where: { tenant_id: tenantId, id: { in: ids } },
      select: { id: true, name: true },
    }),
  category_id: (prisma: PrismaService, tenantId: string, ids: string[]) =>
    prisma.laborCategory.findMany({
      where: { tenant_id: tenantId, id: { in: ids } },
      select: { id: true, name: true },
    }),
};

async function nameLinkedIds(
  prisma: PrismaService,
  tenantId: string,
  changes: ImportRowChange[],
): Promise<void> {
  for (const [field, find] of Object.entries(NAMED_FIELDS)) {
    const affected = changes.filter((change) => change.field === field);
    const ids = affected
      .flatMap((change) => [change.old, change.new])
      .filter((id) => id !== null);
    if (ids.length === 0) continue;
    const records = byId(await find(prisma, tenantId, ids as never[]));
    const nameOf = (id: ImportRowPreviewValue) =>
      id === null ? null : text(records.get(String(id))?.name) || null;
    for (const change of affected) {
      change.old = nameOf(change.old);
      change.new = nameOf(change.new);
    }
  }
}

/**
 * What the dry-run report shows per row beyond the planned values: a readable name and, for
 * updates of a job that is not applied yet, the fields apply would change.
 */
export async function buildImportRowPreviews(
  prisma: PrismaService,
  tenantId: string,
  job: PreviewJob & { showChanges: boolean },
  rows: PreviewRow[],
): Promise<Map<number, ImportRowPreview>> {
  const [linked, changes] = await Promise.all([
    loadLinked(prisma, tenantId, rows),
    job.showChanges
      ? updateChanges(prisma, tenantId, job, rows)
      : new Map<number, ImportRowChange[]>(),
  ]);
  await nameLinkedIds(prisma, tenantId, [...changes.values()].flat());
  return new Map(
    rows.map((row) => [
      row.row_no,
      {
        record_label: recordLabel(row, linked),
        changes: changes.get(row.row_no) ?? [],
      },
    ]),
  );
}
