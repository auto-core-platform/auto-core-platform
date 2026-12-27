import { UnprocessableEntityException } from '@nestjs/common';
import {
  CostBearer,
  InvoiceTaxMode,
  VehicleSaleStatus,
  type Prisma,
} from '@prisma/client';
import { buildEInvoiceCandidate } from '../e-invoice/e-invoice-candidate.js';
import { loadEInvoiceFacts } from '../e-invoice/e-invoice-facts.js';
import { assertEInvoiceIssuanceAllowed } from '../e-invoice/e-invoice-issuance.gate.js';
import {
  type EInvoicePreparedCandidate,
  isEInvoiceActive,
} from '../e-invoice/e-invoice-issuance.service.js';
import { previewInvoiceNumber } from '../e-invoice/e-invoice-number-preview.js';
import { resolveInvoiceOwnershipFromSource } from '../invoices/invoice-ownership.resolver.js';
import type {
  InvoiceSnapshotCommitService,
  InvoiceWithRelations,
} from '../invoices/invoice-snapshot-commit.service.js';
import type { SiteContextService } from '../site/site-context.service.js';
import {
  buildFinalizeFigures,
  buildVehicleSaleInvoiceData,
  findFinalizeLedgerEntries,
  findSaleForFinalize,
} from './vehicle-sale.finalize.js';
import { loadDefaultRevenueGroups } from '../finance/default-revenue-groups.helpers.js';
import { findSaleLines } from './lines/vehicle-sale-line.store.js';
import {
  isPassThrough,
  type SaleLine,
} from './lines/vehicle-sale-line.rules.js';
import { isNovaLine } from './lines/vehicle-sale-line.nova.js';
import {
  depositPaidLine,
  loadSaleDeposit,
} from './vehicle-sale-deposit-settlement.js';
import { isStandardSale, loadSalePurchaseTax } from './vehicle-sale-tax.js';
import { loadSaleDocumentLanguage } from './vehicle-sale-invoice-texts.js';
import { loadSiteVatRate } from './vehicle-sale-vat.js';

type Draft = Awaited<ReturnType<typeof findSaleForFinalize>>;

/** The invoice as finalize would create it, held in memory: nothing is written. */
async function draftInvoice(
  tx: Prisma.TransactionClient,
  tenantId: string,
  sale: Draft,
  ownership: { siteId: string; legalEntityId: string },
  invoiceDate: Date,
): Promise<InvoiceWithRelations> {
  const purchase = await loadSalePurchaseTax(
    tx,
    tenantId,
    sale.vehicle_id,
    ownership.siteId,
  );
  const figures = buildFinalizeFigures(
    sale,
    await findFinalizeLedgerEntries(tx, tenantId, sale, ownership.siteId),
    await loadSiteVatRate(tx, tenantId, ownership.siteId),
    { standard: true, basis: purchase?.facts.tax_basis ?? null },
  );
  const dueDate = new Date(invoiceDate);
  dueDate.setDate(dueDate.getDate() + 14);
  const data = buildVehicleSaleInvoiceData({
    tenantId,
    posted: sale,
    ownership,
    invoiceDate,
    dueDate,
    figures,
    language: await loadSaleDocumentLanguage(tx, tenantId, sale.customer),
    salePrice: sale.sale_price,
    groups: await loadDefaultRevenueGroups(tx, tenantId),
    lines: await findSaleLines(tx, tenantId, sale.id),
  });
  return {
    ...data,
    id: 'preflight',
    workshop_order_id: null,
    sales_order_id: null,
    cost_bearer: CostBearer.CUSTOMER,
    supply_date_from: null,
    supply_date_to: null,
    due_date_manual: false,
    global_discount_type: null,
    global_discount_value: null,
    notes: null,
    items: data.items.create.map((item, position) => ({
      id: `preflight-${position}`,
      catalog_item_id: null,
      workshop_task_line_item_id: null,
      tax_reason: null,
      line_discount_type: null,
      line_discount_value: null,
      line_discount_gross: null,
      non_revenue: null,
      accounting_snapshot: null,
      is_shop_supplies: false,
      position,
      ...item,
    })),
    customer: sale.customer,
    vehicle: sale.vehicle,
  } as unknown as InvoiceWithRelations;
}

export const VEHICLE_SALE_PASS_THROUGH_E_INVOICE =
  'VEHICLE_SALE_PASS_THROUGH_E_INVOICE';

export const VEHICLE_SALE_NOVA_E_INVOICE = 'VEHICLE_SALE_NOVA_E_INVOICE';

/**
 * AUT-4550/4555: a structured invoice cannot mix "not subject to VAT" with other categories (until slice B8).
 */
function assertNoNonRevenueLines(lines: readonly SaleLine[]): void {
  if (lines.some(isPassThrough)) {
    throw new UnprocessableEntityException({
      code: VEHICLE_SALE_PASS_THROUGH_E_INVOICE,
      message:
        'This buyer needs a structured e-invoice. Money paid for the customer cannot be on it.',
    });
  }
  if (lines.some(isNovaLine)) {
    throw new UnprocessableEntityException({
      code: VEHICLE_SALE_NOVA_E_INVOICE,
      message:
        'This buyer needs a structured e-invoice. NoVA cannot be on it yet.',
    });
  }
}

/** The preflight of a vehicle sale; margin scheme sales are refused by the commit gate. */
export function vehicleSaleCandidate(
  snapshotCommit: InvoiceSnapshotCommitService,
  siteContext: SiteContextService,
  { id, tenantId, siteId }: { id: string; tenantId: string; siteId: string },
): (tx: Prisma.TransactionClient) => Promise<EInvoicePreparedCandidate> {
  return async (tx) => {
    const sale = await findSaleForFinalize(tx, id, tenantId, siteId);
    if (
      sale.status !== VehicleSaleStatus.DRAFT ||
      sale.trade_in_purchase_id ||
      !isStandardSale(sale.vehicle, sale.margin_waived)
    ) {
      return null;
    }
    const sourceIdentity = {
      sales_order_id: null,
      workshop_order_id: null,
      vehicle_sale_id: sale.id,
      site_id: sale.site_id,
    };
    const authorizedSiteIds = await siteContext.listAuthorizedSiteIds(tx);
    const ownership = await resolveInvoiceOwnershipFromSource(
      tx,
      tenantId,
      authorizedSiteIds,
      sourceIdentity,
    );
    const { legalEntityId } = ownership;
    if (!(await isEInvoiceActive(tx, tenantId, legalEntityId))) return null;
    const invoice = await draftInvoice(
      tx,
      tenantId,
      sale,
      ownership,
      new Date(),
    );
    // The same deposit finalize credits, so the preflight judges the invoice that would be written (AUT-4444).
    const deposit = await loadSaleDeposit(tx, tenantId, sale);
    const prepared = await snapshotCommit.prepareV2Snapshot({
      tx,
      tenantId,
      invoice,
      lockInvoiceRow: false,
      lockLogo: false,
      depositPaid: deposit ? depositPaidLine(deposit) : undefined,
      commitmentContext: {
        tenantId,
        sourceIdentity,
        authorizedSiteIds: [...authorizedSiteIds],
        ownership,
      },
    });
    const structured = await assertEInvoiceIssuanceAllowed(tx, {
      tenantId,
      legalEntityId,
      customer: sale.customer,
      supplyDate: prepared.supplyTo,
      taxMode: InvoiceTaxMode.STANDARD,
    });
    if (!structured) return null;
    assertNoNonRevenueLines(await findSaleLines(tx, tenantId, sale.id));
    return buildEInvoiceCandidate(
      {
        tenantId,
        siteId: ownership.siteId,
        legalEntityId,
        sourceId: sale.id,
        draftVersion: sale.updatedAt.toISOString(),
        profile: structured.profile,
        snapshot: prepared.snapshot,
        facts: await loadEInvoiceFacts(tx, tenantId, legalEntityId, {
          ...invoice,
          id: null,
        }),
      },
      await previewInvoiceNumber(tx, tenantId, ownership),
    );
  };
}
