import {
  InvoiceTaxMode,
  WorkshopLineItemType,
  type Prisma,
} from '@prisma/client';
import type { TaxCaseContext, TaxCaseDocumentKind } from './tax-case.js';

type TaxCaseSource = {
  sales_order_id: string | null;
  workshop_order_id: string | null;
  vehicle_sale_id: string | null;
  tax_mode: InvoiceTaxMode;
  customer: TaxCaseContext['customer'];
  vehicle?: TaxCaseContext['vehicle'];
  items: Array<{ workshop_task_line_item_id: string | null }>;
};

async function documentKind(
  db: Prisma.TransactionClient,
  tenantId: string,
  invoice: TaxCaseSource,
): Promise<TaxCaseDocumentKind> {
  if (invoice.vehicle_sale_id) return 'VEHICLE_SALE';
  if (!invoice.workshop_order_id) return 'SALES';
  const lineIds = invoice.items.flatMap((item) =>
    item.workshop_task_line_item_id ? [item.workshop_task_line_item_id] : [],
  );
  const serviceLines = lineIds.length
    ? await db.workshopTaskLineItem.count({
        where: {
          tenant_id: tenantId,
          id: { in: lineIds },
          type: { not: WorkshopLineItemType.PART },
        },
      })
    : 0;
  // A repair with parts is one service; parts without fitting are a supply.
  return serviceLines > 0 ? 'WORKSHOP_SERVICE' : 'WORKSHOP_PARTS';
}

export async function loadTaxCaseContext(
  db: Prisma.TransactionClient,
  tenantId: string,
  invoice: TaxCaseSource,
  seller: TaxCaseContext['seller'],
  on: Date,
): Promise<TaxCaseContext> {
  const kind = await documentKind(db, tenantId, invoice);
  return {
    kind,
    taxMode: invoice.tax_mode,
    seller: { country_iso: seller.country_iso, vat_id: seller.vat_id },
    customer: invoice.customer,
    vehicle: kind === 'VEHICLE_SALE' ? (invoice.vehicle ?? null) : null,
    on,
  };
}
