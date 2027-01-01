import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { vendorCreditsPostedIn } from '../../purchase/purchase-posting-date.js';
import {
  CREDIT_BILL_LINE_SELECT,
  CREDIT_COST_TYPE_SELECT,
  creditCostType,
} from '../../purchase/vendor-credit-cost-type.js';
import { netOfGross } from '../../purchase/vendor-credit-note.helpers.js';
import type { AccountingExportAllocationRules } from './accounting-export-allocation-rules.js';
import { buildExportDocumentDateFilter } from './accounting-export-period.js';
import {
  buildPurchaseInvoiceCandidate,
  costTypeAccount,
  resolvePurchaseInvoiceOwner,
} from './accounting-export-purchase-invoices.js';
import type { AccountingExportCandidate } from './accounting-export.types.js';

const CREDIT_SELECT = {
  id: true,
  credit_number: true,
  credit_date: true,
  posting_date: true,
  total_amount: true,
  tax_rate: true,
  tax_code: true,
  export_tax_rate: true,
  legal_entity_id: true,
  vendor: { select: { id: true, name: true, account_number: true } },
  ...CREDIT_COST_TYPE_SELECT,
  purchase_invoice: {
    select: {
      vendor_invoice_number: true,
      lines: { select: CREDIT_BILL_LINE_SELECT },
    },
  },
} satisfies Prisma.VendorCreditNoteSelect;

export type ExportVendorCreditNote = Prisma.VendorCreditNoteGetPayload<{
  select: typeof CREDIT_SELECT;
}>;

/**
 * A supplier credit note is booked like a bill with one negative line, so it gets the same input tax key and
 * account on the opposite booking side, in its own rows (AUT-2779). The account follows its cost type (AUT-4885).
 */
export function buildVendorCreditNoteCandidate(
  credit: ExportVendorCreditNote,
  tenantLegalEntityIds: string[],
  rules: AccountingExportAllocationRules,
): AccountingExportCandidate {
  const net = netOfGross(credit.total_amount, credit.tax_rate).neg();
  const gross = credit.total_amount.neg();
  const invoice = {
    id: credit.id,
    vendor_invoice_number: credit.credit_number,
    invoice_date: credit.credit_date,
    posting_date: credit.posting_date,
    total_amount: gross,
    legal_entity_id: credit.legal_entity_id,
    vendor: credit.vendor,
    lines: [
      {
        id: credit.id,
        quantity: new Prisma.Decimal(1),
        unit_price: net,
        tax_rate: credit.tax_rate,
        tax_code: credit.tax_code,
        export_tax_rate: credit.export_tax_rate,
        line_total: gross,
        purchase_order_item: null,
        cost_type: creditCostType(credit, (type) =>
          costTypeAccount(type, rules),
        ),
        // A derived one stays out of the hash: credits exported before must not look changed.
        hashed_cost_type: credit.cost_type_chosen
          ? (credit.cost_type ?? 'NONE')
          : null,
      },
    ],
  };
  const candidate = buildPurchaseInvoiceCandidate(
    { invoice, ...resolvePurchaseInvoiceOwner(invoice, tenantLegalEntityIds) },
    rules,
  );
  const billNumber = credit.purchase_invoice?.vendor_invoice_number;
  return {
    ...candidate,
    kind: 'VENDOR_CREDIT_NOTE',
    rows: candidate.rows.map((row) => ({
      ...row,
      documentKind: 'VENDOR_CREDIT_NOTE' as const,
      bookingText: row.bookingText.replace(/^ER /, 'GS '),
      ...(billNumber ? { originalInvoiceNumber: billNumber } : {}),
    })),
    blockers: candidate.blockers.map((entry) => ({
      ...entry,
      documentKind: 'VENDOR_CREDIT_NOTE' as const,
    })),
    // Money back from the supplier: the opposite sign of a bill.
    grossTotal: credit.total_amount.toFixed(2),
  };
}

/** Credit notes of one legal entity (and unassigned ones, listed as blocked) posted in the period. */
export async function loadVendorCreditNoteCandidates(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
  rules: AccountingExportAllocationRules,
): Promise<AccountingExportCandidate[]> {
  const [credits, entities] = await Promise.all([
    prisma.vendorCreditNote.findMany({
      where: {
        tenant_id: tenantId,
        OR: [{ legal_entity_id: legalEntityId }, { legal_entity_id: null }],
        AND: vendorCreditsPostedIn(
          buildExportDocumentDateFilter(dateFrom, dateTo),
        ),
      },
      select: CREDIT_SELECT,
      orderBy: [{ credit_date: 'asc' }, { id: 'asc' }],
    }),
    prisma.legalEntity.findMany({
      where: { tenant_id: tenantId, is_active: true },
      select: { id: true },
    }),
  ]);
  const entityIds = entities.map((entity) => entity.id);
  return credits.map((credit) =>
    buildVendorCreditNoteCandidate(credit, entityIds, rules),
  );
}
