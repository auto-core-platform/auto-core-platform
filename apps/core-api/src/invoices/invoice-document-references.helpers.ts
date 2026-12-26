import { WorkshopLineItemType, type Prisma } from '@prisma/client';

/**
 * AUT-4423: what lets a customer match the document to the work (order, mileage, units, part
 * numbers). Read once at issue and frozen on the snapshot; absent values add no field.
 */
export type InvoiceDocumentReferences = {
  order_number?: string;
  /** Mileage in km; 0 is a value. */
  mileage?: number;
  /** Calendar day, YYYY-MM-DD; vehicle sales only. */
  first_registration_date?: string;
};

export type InvoiceLineReferences = { unit?: string; part_number?: string };

/** The site filter every source lookup carries. */
type SiteScope = { in: string[] };

type ReferenceSource = {
  workshop_order_id: string | null;
  sales_order_id: string | null;
  vehicle_sale_id: string | null;
  vehicle: {
    mileage: number | null;
    first_registration_date: Date | null;
  } | null;
};

/** item_no values ACP writes when a part line has no number. */
const PLACEHOLDER_ITEM_NOS: ReadonlySet<string> = new Set(['PART', 'MISC']);

async function workshopReferences(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteScope: SiteScope,
  orderId: string,
): Promise<InvoiceDocumentReferences> {
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteScope },
    select: { order_number: true, odometer: true },
  });
  return {
    ...(order?.order_number ? { order_number: order.order_number } : {}),
    ...(order?.odometer != null ? { mileage: order.odometer } : {}),
  };
}

async function vehicleSaleReferences(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteScope: SiteScope,
  saleId: string,
  vehicle: ReferenceSource['vehicle'],
): Promise<InvoiceDocumentReferences> {
  const sale = await tx.vehicleSale.findFirst({
    where: { id: saleId, tenant_id: tenantId, site_id: siteScope },
    select: { sale_number: true },
  });
  const registered = vehicle?.first_registration_date;
  return {
    ...(sale?.sale_number ? { order_number: sale.sale_number } : {}),
    ...(vehicle?.mileage != null ? { mileage: vehicle.mileage } : {}),
    ...(registered
      ? { first_registration_date: registered.toISOString().slice(0, 10) }
      : {}),
  };
}

export async function loadInvoiceDocumentReferences(
  tx: Prisma.TransactionClient,
  tenantId: string,
  authorizedSiteIds: readonly string[],
  invoice: ReferenceSource,
): Promise<InvoiceDocumentReferences> {
  const siteScope = { in: [...authorizedSiteIds] };
  if (invoice.workshop_order_id) {
    return workshopReferences(
      tx,
      tenantId,
      siteScope,
      invoice.workshop_order_id,
    );
  }
  if (invoice.vehicle_sale_id) {
    return vehicleSaleReferences(
      tx,
      tenantId,
      siteScope,
      invoice.vehicle_sale_id,
      invoice.vehicle,
    );
  }
  if (!invoice.sales_order_id) return {};
  const order = await tx.salesOrder.findFirst({
    where: {
      id: invoice.sales_order_id,
      tenant_id: tenantId,
      site_id: siteScope,
    },
    select: { order_number: true },
  });
  return order?.order_number ? { order_number: order.order_number } : {};
}

type LineReferenceSource = {
  catalogItem: { sku?: string | null; unit?: string | null } | null;
  workshopLineType: WorkshopLineItemType | null;
  workshopItemNo: string | null;
  vehicleSale: boolean;
  shopSupplies: boolean;
};

function lineUnit(source: LineReferenceSource): string | undefined {
  if (source.workshopLineType === WorkshopLineItemType.LABOR) return 'h';
  // Fees and shop supplies are flat amounts.
  if (source.workshopLineType === WorkshopLineItemType.FEE) return undefined;
  if (source.shopSupplies) return undefined;
  return source.catalogItem?.unit ?? (source.vehicleSale ? 'pcs' : undefined);
}

function linePartNumber(source: LineReferenceSource): string | undefined {
  const type = source.workshopLineType;
  if (type && type !== WorkshopLineItemType.PART) return undefined;
  const typed = source.workshopItemNo?.trim();
  if (typed && !PLACEHOLDER_ITEM_NOS.has(typed)) return typed;
  return source.catalogItem?.sku?.trim() || undefined;
}

export function invoiceLineReferences(
  source: LineReferenceSource,
): InvoiceLineReferences {
  const unit = lineUnit(source);
  const partNumber = linePartNumber(source);
  return {
    ...(unit ? { unit } : {}),
    ...(partNumber ? { part_number: partNumber } : {}),
  };
}

/** Copies the frozen header references of a snapshot; nothing for a value it does not have. */
export function pickDocumentReferences({
  order_number,
  mileage,
  first_registration_date,
}: InvoiceDocumentReferences): InvoiceDocumentReferences {
  return {
    ...(order_number ? { order_number } : {}),
    ...(mileage != null ? { mileage } : {}),
    ...(first_registration_date ? { first_registration_date } : {}),
  };
}

export function pickLineReferences({
  unit,
  part_number,
}: InvoiceLineReferences): InvoiceLineReferences {
  return {
    ...(unit ? { unit } : {}),
    ...(part_number ? { part_number } : {}),
  };
}
