import type { Prisma } from '@prisma/client';
import type { PermissionId } from '../permissions/permission-catalogue.js';

export const STAFF_TASK_LINK_TYPES = [
  'customer',
  'vehicle',
  'workshop_order',
  'invoice',
  'sales_order',
  'vehicle_sale',
] as const;
export type StaffTaskLinkType = (typeof STAFF_TASK_LINK_TYPES)[number];

/** Column of `staff_tasks` that holds the id of each link type. */
export const LINK_COLUMNS = {
  customer: 'customer_id',
  vehicle: 'vehicle_id',
  workshop_order: 'workshop_order_id',
  invoice: 'invoice_id',
  sales_order: 'sales_order_id',
  vehicle_sale: 'vehicle_sale_id',
} as const satisfies Record<StaffTaskLinkType, string>;

export type LinkColumn = (typeof LINK_COLUMNS)[StaffTaskLinkType];
export type LinkIds = Partial<Record<LinkColumn, string | null>>;

const LINK_PERMISSIONS: Record<StaffTaskLinkType, PermissionId> = {
  customer: 'customer.read',
  vehicle: 'vehicle.read',
  workshop_order: 'workshop.order.read',
  invoice: 'invoice.read',
  sales_order: 'sales.order.read',
  vehicle_sale: 'vehicle_sale.read',
};

/** What the caller may see: the tenant, the sites of the request and the permissions of the member. */
export type LinkViewer = {
  tenantId: string;
  siteIds: readonly string[];
  permissions: ReadonlySet<PermissionId>;
};

export type LinkRecord = {
  id: string;
  label: string;
  /** The customer the record belongs to, if any. */
  customerId: string | null;
  phone?: string | null;
};

type LinkDb = Pick<
  Prisma.TransactionClient,
  | 'customer'
  | 'vehicle'
  | 'workshopOrder'
  | 'invoice'
  | 'salesOrder'
  | 'vehicleSale'
>;

const customerLabel = (row: {
  company_name: string | null;
  first_name: string;
  last_name: string;
}) => row.company_name || `${row.first_name} ${row.last_name}`.trim();

type Loader = (
  db: LinkDb,
  viewer: LinkViewer,
  ids: string[],
) => Promise<LinkRecord[]>;

const siteWhere = (viewer: LinkViewer) => ({
  tenant_id: viewer.tenantId,
  site_id: { in: [...viewer.siteIds] },
});

const toRecord = (
  row: { id: string; customer_id: string | null },
  label: string,
) => ({ id: row.id, label, customerId: row.customer_id });

const LOADERS: Record<StaffTaskLinkType, Loader> = {
  customer: async (db, viewer, ids) => {
    const rows = await db.customer.findMany({
      where: { tenant_id: viewer.tenantId, id: { in: ids } },
      select: {
        id: true,
        company_name: true,
        first_name: true,
        last_name: true,
        phone: true,
      },
    });
    return rows.map((row) => ({
      id: row.id,
      label: customerLabel(row),
      customerId: row.id,
      phone: row.phone,
    }));
  },
  vehicle: async (db, viewer, ids) => {
    const rows = await db.vehicle.findMany({
      where: { tenant_id: viewer.tenantId, id: { in: ids } },
      select: {
        id: true,
        make: true,
        model: true,
        plate: true,
        customer_id: true,
      },
    });
    return rows.map((row) => ({
      id: row.id,
      label: [row.plate, row.make, row.model].filter(Boolean).join(' '),
      customerId: row.customer_id,
    }));
  },
  workshop_order: async (db, viewer, ids) => {
    const rows = await db.workshopOrder.findMany({
      where: { ...siteWhere(viewer), id: { in: ids } },
      select: { id: true, order_number: true, customer_id: true },
    });
    return rows.map((row) => toRecord(row, row.order_number));
  },
  invoice: async (db, viewer, ids) => {
    const rows = await db.invoice.findMany({
      where: {
        ...(viewer.permissions.has('invoice.read.all_sites')
          ? { tenant_id: viewer.tenantId }
          : siteWhere(viewer)),
        id: { in: ids },
      },
      select: { id: true, invoice_number: true, customer_id: true },
    });
    return rows.map((row) => toRecord(row, row.invoice_number ?? ''));
  },
  sales_order: async (db, viewer, ids) => {
    const rows = await db.salesOrder.findMany({
      where: { ...siteWhere(viewer), id: { in: ids } },
      select: { id: true, order_number: true, customer_id: true },
    });
    return rows.map((row) => toRecord(row, row.order_number));
  },
  vehicle_sale: async (db, viewer, ids) => {
    const rows = await db.vehicleSale.findMany({
      where: { ...siteWhere(viewer), id: { in: ids } },
      select: { id: true, sale_number: true, customer_id: true },
    });
    return rows.map((row) => toRecord(row, row.sale_number));
  },
};

export type LinkLookup = Map<string, LinkRecord>;

const key = (type: StaffTaskLinkType, id: string) => `${type}:${id}`;

export function lookupLink(
  lookup: LinkLookup,
  type: StaffTaskLinkType,
  id: string,
): LinkRecord | undefined {
  return lookup.get(key(type, id));
}

/**
 * Loads every linked record of the given tasks that the viewer may see, in one query per link type. A record the
 * viewer has no right for, or that no longer exists, is simply absent from the result.
 */
export async function loadLinks(
  db: LinkDb,
  viewer: LinkViewer,
  tasks: readonly LinkIds[],
): Promise<LinkLookup> {
  const lookup: LinkLookup = new Map();
  await Promise.all(
    STAFF_TASK_LINK_TYPES.map(async (type) => {
      if (!viewer.permissions.has(LINK_PERMISSIONS[type])) return;
      const column = LINK_COLUMNS[type];
      const ids = [...new Set(tasks.flatMap((task) => task[column] ?? []))];
      if (ids.length === 0) return;
      for (const record of await LOADERS[type](db, viewer, ids)) {
        lookup.set(key(type, record.id), record);
      }
    }),
  );
  return lookup;
}
