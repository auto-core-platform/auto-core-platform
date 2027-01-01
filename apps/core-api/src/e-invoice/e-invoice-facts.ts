import type { CostBearer, DiscountType, Prisma } from '@prisma/client';
import {
  payerReferenceOf,
  salesOrderNumberFor,
} from '../invoices/invoice-payer-reference.helpers.js';
import type {
  EInvoiceFrozenFacts,
  EInvoiceSnapshot,
} from '../finance/einvoice/einvoice-standard-invoice.js';
import type { EInvoiceSourceUnit } from '../finance/einvoice/einvoice-units.js';

/** The draft invoice whose facts an e-invoice needs beyond its snapshot. */
export type EInvoiceFactSource = {
  /** Null while the invoice does not exist yet (vehicle sale preflight). */
  id: string | null;
  customer_id: string;
  vehicle_sale_id: string | null;
  /** AUT-4588: the workshop order whose payer numbers are the order reference. */
  workshop_order_id?: string | null;
  /** AUT-4910: the sales order whose customer order number is the order reference. */
  sales_order_id?: string | null;
  /** The invoice's site, which is the site of its source order. */
  site_id?: string | null;
  cost_bearer?: CostBearer | null;
  global_discount_type: DiscountType | null;
  global_discount_value: Prisma.Decimal | null;
  global_discount_target_gross?: Prisma.Decimal | null;
  items: {
    id: string;
    gross_unit_price: Prisma.Decimal | null;
    line_discount_gross?: Prisma.Decimal | null;
  }[];
  /** By line id: units frozen in a collective snapshot, used instead of the stored lines. */
  frozenUnits?: Readonly<Record<string, EInvoiceSourceUnit>>;
  /** AUT-4910: the one customer order number a collective snapshot's delivery notes share. */
  frozenOrderReference?: string;
};

/** AUT-4910: the e-invoice has one order reference, so only a number all delivery notes share is sent. */
export function sharedOrderNumberOf({
  deliveries,
}: EInvoiceSnapshot): string | undefined {
  const numbers = new Set(
    deliveries?.map((delivery) => delivery.customer_order_number),
  );
  return numbers.size === 1 ? [...numbers][0] : undefined;
}

/** Units of a snapshot with deliveries; undefined for every other one. A line without a unit is left out and refused. */
export function frozenUnitsOf({
  deliveries,
  items,
}: EInvoiceSnapshot): Record<string, EInvoiceSourceUnit> | undefined {
  if (!deliveries) return undefined;
  const units: Record<string, EInvoiceSourceUnit> = {};
  for (const { id, unit } of items) {
    if (unit) units[id] = { unit };
  }
  return units;
}

/**
 * BT-130 comes from the source line: workshop labour is billed in hours, parts in the unit of
 * their catalog item, a vehicle as one piece. Every other line has no unit and blocks issuing.
 */
async function lineUnits(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoice: EInvoiceFactSource,
): Promise<Readonly<Record<string, EInvoiceSourceUnit>>> {
  if (invoice.frozenUnits) return invoice.frozenUnits;
  if (invoice.vehicle_sale_id) {
    return Object.fromEntries(
      invoice.items.map((item) => [item.id, { unit: 'pcs' }]),
    );
  }
  const rows = await tx.invoiceItem.findMany({
    where: { tenant_id: tenantId, invoice_id: invoice.id ?? '' },
    select: {
      id: true,
      catalog_item: { select: { unit: true } },
      workshop_task_line_item: {
        select: { type: true, is_fixed_price: true },
      },
    },
  });
  const units: Record<string, EInvoiceSourceUnit> = {};
  for (const row of rows) {
    const line = row.workshop_task_line_item;
    // AUT-4352: a fixed-price labour line is billed once, not in hours.
    const unit =
      line?.type === 'LABOR'
        ? line.is_fixed_price
          ? 'pcs'
          : 'h'
        : row.catalog_item?.unit;
    if (unit) units[row.id] = { unit };
  }
  return units;
}

type Endpoint = {
  electronic_address: string | null;
  electronic_address_scheme: string | null;
};

/** The address and its scheme are one pair: a draft override replaces both. */
function buyerEndpoint(override: Endpoint | null, recipient: Endpoint | null) {
  const source = override?.electronic_address ? override : recipient;
  return {
    electronicAddress: source?.electronic_address ?? null,
    electronicAddressScheme: source?.electronic_address_scheme ?? null,
  };
}

/** AUT-4910: the customer's order number of the sales order. */
async function salesOrderReference(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoice: EInvoiceFactSource,
): Promise<string | null> {
  if (!invoice.sales_order_id) return null;
  const order = await tx.salesOrder.findFirst({
    where: {
      id: invoice.sales_order_id,
      tenant_id: tenantId,
      site_id: invoice.site_id ?? undefined,
    },
    select: {
      payer_order_number: true,
      customer_id: true,
      bill_to_customer_id: true,
    },
  });
  return order ? salesOrderNumberFor(order, invoice.customer_id) : null;
}

/** AUT-4588: the payer's order number, or else the approval number, of the workshop order. */
async function payerOrderReference(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoice: EInvoiceFactSource,
): Promise<string | null> {
  if (!invoice.workshop_order_id) return null;
  const order = await tx.workshopOrder.findFirst({
    where: {
      id: invoice.workshop_order_id,
      tenant_id: tenantId,
      site_id: invoice.site_id ?? undefined,
    },
    select: {
      payer_order_number: true,
      payer_approval_number: true,
      payer_approval_date: true,
      payer_approval_name: true,
    },
  });
  const reference = payerReferenceOf({
    cost_bearer: invoice.cost_bearer,
    workshop_order: order,
  });
  return reference?.order_number ?? reference?.approval_number ?? null;
}

/** Entered gross prices and discounts of the lines, by line id. */
function enteredGross(
  items: EInvoiceFactSource['items'],
): Pick<EInvoiceFrozenFacts, 'grossUnitPrices' | 'lineDiscountGross'> {
  const grossUnitPrices: Record<string, string> = {};
  const lineDiscountGross: Record<string, string> = {};
  for (const item of items) {
    if (item.gross_unit_price) {
      grossUnitPrices[item.id] = item.gross_unit_price.toFixed(2);
    }
    if (item.line_discount_gross) {
      lineDiscountGross[item.id] = item.line_discount_gross.toFixed(2);
    }
  }
  return {
    grossUnitPrices,
    // Absent without one, so the facts of other invoices stay as they were.
    ...(Object.keys(lineDiscountGross).length > 0 ? { lineDiscountGross } : {}),
  };
}

function invoiceDiscount(
  invoice: EInvoiceFactSource,
): Pick<EInvoiceFrozenFacts, 'globalDiscount' | 'targetGross'> {
  return {
    globalDiscount:
      invoice.global_discount_type && invoice.global_discount_value
        ? {
            type: invoice.global_discount_type,
            value: invoice.global_discount_value.toFixed(2),
          }
        : null,
    ...(invoice.global_discount_target_gross
      ? { targetGross: invoice.global_discount_target_gross.toFixed(2) }
      : {}),
  };
}

type EInvoiceFactRows = {
  seller: Endpoint & {
    seller_contact_name: string | null;
    payment_means_code: string | null;
  };
  recipient: (Endpoint & { buyer_reference: string | null }) | null;
  override:
    | (Endpoint & {
        buyer_reference: string | null;
        purchase_order_reference: string | null;
      })
    | null;
  /** The reference of the source document; the override wins. */
  purchaseOrderReference: string | null;
  lineUnits: Readonly<Record<string, EInvoiceSourceUnit>>;
};

/** The facts from rows the caller has already read. */
export function toEInvoiceFacts(
  invoice: EInvoiceFactSource,
  read: EInvoiceFactRows,
): EInvoiceFrozenFacts {
  const { seller, recipient, override } = read;
  return {
    seller: {
      contactName: seller.seller_contact_name,
      electronicAddress: seller.electronic_address,
      electronicAddressScheme: seller.electronic_address_scheme,
      paymentMeansCode: seller.payment_means_code,
    },
    buyer: buyerEndpoint(override, recipient),
    buyerReference:
      override?.buyer_reference ?? recipient?.buyer_reference ?? null,
    purchaseOrderReference:
      override?.purchase_order_reference ?? read.purchaseOrderReference,
    lineUnits: read.lineUnits,
    ...enteredGross(invoice.items),
    ...invoiceDiscount(invoice),
  };
}

export async function loadEInvoiceFacts(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
  invoice: EInvoiceFactSource,
): Promise<EInvoiceFrozenFacts> {
  const seller = await tx.legalEntity.findFirstOrThrow({
    where: { id: legalEntityId, tenant_id: tenantId },
    select: {
      seller_contact_name: true,
      electronic_address: true,
      electronic_address_scheme: true,
      payment_means_code: true,
    },
  });
  const recipient = await tx.eInvoiceRecipientRequirement.findFirst({
    where: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      customer_id: invoice.customer_id,
    },
  });
  const override = invoice.id
    ? await tx.invoiceEInvoiceOverride.findFirst({
        where: { tenant_id: tenantId, invoice_id: invoice.id },
      })
    : null;
  return toEInvoiceFacts(invoice, {
    seller,
    recipient,
    override,
    purchaseOrderReference:
      override?.purchase_order_reference ??
      invoice.frozenOrderReference ??
      (await payerOrderReference(tx, tenantId, invoice)) ??
      (await salesOrderReference(tx, tenantId, invoice)),
    lineUnits: await lineUnits(tx, tenantId, invoice),
  });
}

/**
 * A credit note repeats the frozen facts of the structured invoice it corrects. An original that was
 * issued as a PDF has none, so they are read from the original draft data and the master data. A collective
 * original also gives the units it has frozen.
 */
export async function loadCorrectionFacts(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
  invoice: EInvoiceFactSource,
  original: EInvoiceSnapshot,
): Promise<EInvoiceFrozenFacts> {
  const frozen = original.e_invoice?.facts as EInvoiceFrozenFacts | undefined;
  return (
    frozen ??
    loadEInvoiceFacts(tx, tenantId, legalEntityId, {
      ...invoice,
      frozenUnits: frozenUnitsOf(original),
      frozenOrderReference: sharedOrderNumberOf(original),
    })
  );
}
