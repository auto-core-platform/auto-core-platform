import type { Prisma } from '@prisma/client';
import {
  LIST_COUNT_CAP,
  LIST_COUNT_PROBE_TAKE,
} from './list-cursor.constants.js';

export type CappedListCountResult = {
  count: number;
  isCapped: boolean;
};

function cappedCountFromRows(
  rows: readonly { id: string }[],
): CappedListCountResult {
  if (rows.length >= LIST_COUNT_PROBE_TAKE) {
    return { count: LIST_COUNT_CAP, isCapped: true };
  }
  return { count: rows.length, isCapped: false };
}

/** Bounded match count for catalog items (ADR-0035 §5). */
export async function cappedCatalogItemListCount(
  db: {
    catalogItem: Pick<Prisma.TransactionClient['catalogItem'], 'findMany'>;
  },
  where: Prisma.CatalogItemWhereInput,
): Promise<CappedListCountResult> {
  const rows = await db.catalogItem.findMany({
    where,
    select: { id: true },
    take: LIST_COUNT_PROBE_TAKE,
  });
  return cappedCountFromRows(rows);
}

/** Bounded match count for credit notes (ADR-0035 §5); site-scoped, runs inside the scope-context snapshot. */
export async function cappedCreditNoteListCount(
  db: { creditNote: Pick<Prisma.TransactionClient['creditNote'], 'findMany'> },
  where: Prisma.CreditNoteWhereInput,
): Promise<CappedListCountResult> {
  const rows = await db.creditNote.findMany({
    where,
    select: { id: true },
    take: LIST_COUNT_PROBE_TAKE,
  });
  return cappedCountFromRows(rows);
}

/** Bounded match count for incoming bills (purchase invoices, ADR-0035 §5). */
export async function cappedPurchaseInvoiceListCount(
  db: {
    purchaseInvoice: Pick<
      Prisma.TransactionClient['purchaseInvoice'],
      'findMany'
    >;
  },
  where: Prisma.PurchaseInvoiceWhereInput,
): Promise<CappedListCountResult> {
  const rows = await db.purchaseInvoice.findMany({
    where,
    select: { id: true },
    take: LIST_COUNT_PROBE_TAKE,
  });
  return cappedCountFromRows(rows);
}

/** Bounded match count for purchase orders (ADR-0035 §5); site-scoped, runs inside the scope-context snapshot. */
export async function cappedPurchaseOrderListCount(
  db: {
    purchaseOrder: Pick<Prisma.TransactionClient['purchaseOrder'], 'findMany'>;
  },
  scope: { tenantId: string; siteId: string },
  where: Prisma.PurchaseOrderWhereInput,
): Promise<CappedListCountResult> {
  const rows = await db.purchaseOrder.findMany({
    where: {
      AND: [where, { tenant_id: scope.tenantId, site_id: scope.siteId }],
    },
    select: { id: true },
    take: LIST_COUNT_PROBE_TAKE,
  });
  return cappedCountFromRows(rows);
}

/** Bounded match count for tyre sets (ADR-0035 §5); site-scoped, runs inside the scope-context snapshot. */
export async function cappedTyreSetListCount(
  db: { tyreSet: Pick<Prisma.TransactionClient['tyreSet'], 'findMany'> },
  scope: { tenantId: string; siteId: string },
  where: Prisma.TyreSetWhereInput,
): Promise<CappedListCountResult> {
  const rows = await db.tyreSet.findMany({
    where: {
      AND: [where, { tenant_id: scope.tenantId, site_id: scope.siteId }],
    },
    select: { id: true },
    take: LIST_COUNT_PROBE_TAKE,
  });
  return cappedCountFromRows(rows);
}

/** Bounded match count for stocktakes (ADR-0035 §5); site-scoped, runs inside the scope-context snapshot. */
export async function cappedInventoryCountListCount(
  db: {
    inventoryCount: Pick<
      Prisma.TransactionClient['inventoryCount'],
      'findMany'
    >;
  },
  scope: { tenantId: string; siteId: string },
  where: Prisma.InventoryCountWhereInput,
): Promise<CappedListCountResult> {
  const rows = await db.inventoryCount.findMany({
    where: {
      AND: [where, { tenant_id: scope.tenantId, site_id: scope.siteId }],
    },
    select: { id: true },
    take: LIST_COUNT_PROBE_TAKE,
  });
  return cappedCountFromRows(rows);
}

/** Bounded match count for the Gewährleistung-due list (ADR-0035 §5); scoped to the resolved site(s), runs inside the scope-context snapshot. */
export async function cappedGewaehrleistungDueListCount(
  db: {
    vehicleSale: Pick<Prisma.TransactionClient['vehicleSale'], 'findMany'>;
  },
  scope: { tenantId: string; siteIds: readonly string[] },
  where: Prisma.VehicleSaleWhereInput,
): Promise<CappedListCountResult> {
  const rows = await db.vehicleSale.findMany({
    where: {
      AND: [
        where,
        { tenant_id: scope.tenantId, site_id: { in: [...scope.siteIds] } },
      ],
    },
    select: { id: true },
    take: LIST_COUNT_PROBE_TAKE,
  });
  return cappedCountFromRows(rows);
}

/** Bounded match count for suppliers (vendors, ADR-0035 §5); tenant-scoped. */
export async function cappedVendorListCount(
  db: { vendor: Pick<Prisma.TransactionClient['vendor'], 'findMany'> },
  where: Prisma.VendorWhereInput,
): Promise<CappedListCountResult> {
  const rows = await db.vendor.findMany({
    where,
    select: { id: true },
    take: LIST_COUNT_PROBE_TAKE,
  });
  return cappedCountFromRows(rows);
}

/** Bounded match count for dealer stock vehicles (ADR-0035 §5). */
export async function cappedVehicleListCount(
  db: { vehicle: Pick<Prisma.TransactionClient['vehicle'], 'findMany'> },
  where: Prisma.VehicleWhereInput,
): Promise<CappedListCountResult> {
  const rows = await db.vehicle.findMany({
    where,
    select: { id: true },
    take: LIST_COUNT_PROBE_TAKE,
  });
  return cappedCountFromRows(rows);
}

/** Bounded match count for the invoice list (ADR-0035 §5). */
export async function cappedInvoiceListCount(
  db: { invoice: Pick<Prisma.TransactionClient['invoice'], 'findMany'> },
  where: Prisma.InvoiceWhereInput,
): Promise<CappedListCountResult> {
  const rows = await db.invoice.findMany({
    where,
    select: { id: true },
    take: LIST_COUNT_PROBE_TAKE,
  });
  return cappedCountFromRows(rows);
}

/**
 * Bounded match count for the workshop order list (ADR-0035 §5). Takes the transaction client so the
 * count runs inside the scope-context snapshot (ADR-0038 §4).
 */
export async function cappedWorkshopOrderListCount(
  db: {
    workshopOrder: Pick<Prisma.TransactionClient['workshopOrder'], 'findMany'>;
  },
  scope: { tenantId: string; siteId: string },
  where: Prisma.WorkshopOrderWhereInput,
): Promise<CappedListCountResult> {
  const rows = await db.workshopOrder.findMany({
    where: {
      AND: [where, { tenant_id: scope.tenantId, site_id: scope.siteId }],
    },
    select: { id: true },
    take: LIST_COUNT_PROBE_TAKE,
  });
  return cappedCountFromRows(rows);
}

/** Bounded match count for the customer list (ADR-0035 §5). */
export async function cappedCustomerListCount(
  db: { customer: Pick<Prisma.TransactionClient['customer'], 'findMany'> },
  where: Prisma.CustomerWhereInput,
): Promise<CappedListCountResult> {
  const rows = await db.customer.findMany({
    where,
    select: { id: true },
    take: LIST_COUNT_PROBE_TAKE,
  });
  return cappedCountFromRows(rows);
}

/**
 * Bounded match count for the sales order list (ADR-0035 §5 / D8). Takes the transaction client so the
 * count runs inside the scope-context snapshot (ADR-0038 §4).
 */
export async function cappedSalesOrderListCount(
  db: {
    salesOrder: Pick<Prisma.TransactionClient['salesOrder'], 'findMany'>;
  },
  scope: { tenantId: string; siteId: string },
  where: Prisma.SalesOrderWhereInput,
): Promise<CappedListCountResult> {
  const rows = await db.salesOrder.findMany({
    where: {
      AND: [where, { tenant_id: scope.tenantId, site_id: scope.siteId }],
    },
    select: { id: true },
    take: LIST_COUNT_PROBE_TAKE,
  });
  return cappedCountFromRows(rows);
}

/**
 * Bounded match count for the workshop estimate list (ADR-0035 §5). Takes the transaction client so the
 * count runs inside the scope-context snapshot (ADR-0038 §4).
 */
export async function cappedWorkshopEstimateListCount(
  db: {
    workshopEstimateVersion: Pick<
      Prisma.TransactionClient['workshopEstimateVersion'],
      'findMany'
    >;
  },
  scope: { tenantId: string; siteId: string },
  where: Prisma.WorkshopEstimateVersionWhereInput,
): Promise<CappedListCountResult> {
  const rows = await db.workshopEstimateVersion.findMany({
    where: {
      AND: [
        where,
        { tenant_id: scope.tenantId, estimate: { site_id: scope.siteId } },
      ],
    },
    select: { id: true },
    take: LIST_COUNT_PROBE_TAKE,
  });
  return cappedCountFromRows(rows);
}
