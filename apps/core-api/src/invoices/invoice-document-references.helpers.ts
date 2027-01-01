import {
  CostBearer,
  VehicleSaleLineType,
  WorkshopLineItemType,
  type Prisma,
} from '@prisma/client';
import { salesOrderNumberFor } from './invoice-payer-reference.helpers.js';

/**
 * AUT-4423: what lets a customer match the document to the work (order, mileage, units, part
 * numbers). Read once at issue and frozen on the snapshot; absent values add no field.
 */
export type InvoiceDocumentReferences = {
  order_number?: string;
  /** AUT-4910: the customer's order number of a sales order. */
  customer_order_number?: string;
  /** Mileage in km; 0 is a value. */
  mileage?: number;
  /** Calendar day, YYYY-MM-DD; vehicle sales only. */
  first_registration_date?: string;
};

export type InvoiceLineReferences = { unit?: string; part_number?: string };

/** The site filter every source lookup carries. */
type SiteScope = { in: string[] };

type ReferenceSource = {
  /** The invoice recipient. */
  customer_id: string;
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
    select: {
      order_number: true,
      invoice_only: true,
      customer_id: true,
      bill_to_customer_id: true,
      payer_order_number: true,
    },
  });
  const customerNumber = order
    ? salesOrderNumberFor(order, invoice.customer_id)
    : null;
  return {
    // AUT-3333: the hidden order of an invoice without an order is not printed.
    ...(order?.order_number && !order.invoice_only
      ? { order_number: order.order_number }
      : {}),
    // AUT-4910: the customer's number is theirs, so the hidden order prints it too.
    ...(customerNumber ? { customer_order_number: customerNumber } : {}),
  };
}

type ReferenceArticle = { sku?: string | null; unit?: string | null };

type LineReferenceSource = {
  catalogItem: ReferenceArticle | null;
  workshopLineType: WorkshopLineItemType | null;
  workshopItemNo: string | null;
  workshopDescription: string | null;
  /** Set on vehicle sale invoices only. */
  saleLineType: VehicleSaleLineType | null;
  shopSupplies: boolean;
  /** AUT-4352: a fixed-price labor line counts operations, not hours. */
  fixedPrice?: boolean;
  /** A goodwill split booked the line as "1 x amount", so its unit no longer fits. */
  quantityReplaced: boolean;
};

/** See `splitGoodwillLine`: an amount that does not divide to the cent becomes quantity 1. */
export function isQuantityReplacedByGoodwillSplit(
  billedQuantity: Prisma.Decimal,
  line: {
    quantity: Prisma.Decimal;
    cost_bearer: CostBearer | null;
    workshop_task: { cost_bearer: CostBearer | null };
  },
): boolean {
  const bearer = line.cost_bearer ?? line.workshop_task.cost_bearer;
  return (
    bearer === CostBearer.GOODWILL &&
    billedQuantity.eq(1) &&
    !line.quantity.eq(1)
  );
}

export type SaleLineReference = {
  saleLineType: VehicleSaleLineType;
  catalogItem: ReferenceArticle | null;
};

const SOLD_CAR: SaleLineReference = {
  saleLineType: VehicleSaleLineType.VEHICLE,
  catalogItem: null,
};

/**
 * The sale line behind each invoice item of a vehicle sale, by item position: the invoice items do
 * not link their article. A sale without further lines invoices the car alone.
 */
export async function loadSaleLineReferences(
  tx: Prisma.TransactionClient,
  tenantId: string,
  saleId: string | null,
): Promise<(position: number) => SaleLineReference | null> {
  if (!saleId) return () => null;
  const lines = await tx.vehicleSaleLine.findMany({
    where: { tenant_id: tenantId, vehicle_sale_id: saleId },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    select: {
      line_type: true,
      catalog_item: { select: { sku: true, unit: true } },
    },
  });
  // A discount is part of its target's item, not an item of its own.
  const items = lines.filter(
    (line) => line.line_type !== VehicleSaleLineType.DISCOUNT,
  );
  if (items.every((line) => line.line_type === VehicleSaleLineType.VEHICLE)) {
    return () => SOLD_CAR;
  }
  return (position) => {
    const line = items[position];
    return line
      ? { saleLineType: line.line_type, catalogItem: line.catalog_item }
      : null;
  };
}

function lineUnit(source: LineReferenceSource): string | undefined {
  if (source.quantityReplaced) return undefined;
  if (source.workshopLineType === WorkshopLineItemType.LABOR) {
    return source.fixedPrice ? 'pcs' : 'h';
  }
  // Fees and shop supplies are flat amounts.
  if (source.workshopLineType === WorkshopLineItemType.FEE) return undefined;
  if (source.shopSupplies) return undefined;
  if (source.saleLineType === VehicleSaleLineType.VEHICLE) return 'pcs';
  // Fitting, transfer and other sale lines carry no unit.
  if (
    source.saleLineType &&
    source.saleLineType !== VehicleSaleLineType.ACCESSORY
  ) {
    return undefined;
  }
  return source.catalogItem?.unit ?? undefined;
}

/** The editor stores a typed part's text as number and description alike; that is no number. */
function typedPartNumber({
  workshopItemNo,
  workshopDescription,
}: LineReferenceSource): string | undefined {
  const typed = workshopItemNo?.trim();
  if (!typed || PLACEHOLDER_ITEM_NOS.has(typed)) return undefined;
  return typed.toLowerCase() === workshopDescription?.trim().toLowerCase()
    ? undefined
    : typed;
}

function linePartNumber(source: LineReferenceSource): string | undefined {
  const type = source.workshopLineType;
  if (type && type !== WorkshopLineItemType.PART) return undefined;
  return (
    typedPartNumber(source) ?? (source.catalogItem?.sku?.trim() || undefined)
  );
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
  customer_order_number,
  mileage,
  first_registration_date,
}: InvoiceDocumentReferences): InvoiceDocumentReferences {
  return {
    ...(order_number ? { order_number } : {}),
    ...(customer_order_number ? { customer_order_number } : {}),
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
