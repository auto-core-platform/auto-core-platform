import { Prisma, PurchaseInvoiceStatus } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AccountingExportAllocationRules } from './accounting-export-allocation-rules.js';
import { computeSnapshotHash } from './accounting-export-hash.js';
import { buildExportDocumentDateFilter } from './accounting-export-period.js';
import type {
  AccountingExportBlocker,
  AccountingExportBookingRow,
  AccountingExportCandidate,
} from './accounting-export.types.js';

const EXPORTABLE_STATUSES: PurchaseInvoiceStatus[] = [
  PurchaseInvoiceStatus.POSTED,
  PurchaseInvoiceStatus.PAID,
];

/** DATEV Vorsteuer keys for the German standard rates; a 0 % bill carries none. */
const DATEV_INPUT_TAX_KEY_BY_RATE = new Map<string, string | null>([
  ['19.00', '9'],
  ['7.00', '8'],
  ['0.00', null],
]);

const ACCOUNT_PATTERN = /^[0-9]{1,9}$/;

type PurchaseInvoiceLineFacts = {
  id: string;
  quantity: Prisma.Decimal;
  unit_price: Prisma.Decimal;
  tax_rate: Prisma.Decimal;
  line_total: Prisma.Decimal;
  purchase_order_item: {
    purchase_order: {
      site_id: string | null;
      site: { legal_entity_id: string } | null;
    };
  } | null;
};

export type ExportPurchaseInvoice = {
  id: string;
  vendor_invoice_number: string;
  invoice_date: Date;
  total_amount: Prisma.Decimal;
  vendor: { name: string; account_number: string };
  lines: PurchaseInvoiceLineFacts[];
};

export type OwnedPurchaseInvoice = {
  invoice: ExportPurchaseInvoice;
  /** Null when the bill cannot be tied to exactly one legal entity. */
  legalEntityId: string | null;
  siteId: string | null;
};

/**
 * Incoming bills carry no legal entity of their own. The owner is the entity of
 * the sites of their purchase orders; a bill without order lines belongs to the
 * only legal entity of the tenant, if there is exactly one.
 */
export function resolvePurchaseInvoiceOwner(
  invoice: ExportPurchaseInvoice,
  tenantLegalEntityIds: string[],
): { legalEntityId: string | null; siteId: string | null } {
  const orders = invoice.lines.flatMap((line) =>
    line.purchase_order_item ? [line.purchase_order_item.purchase_order] : [],
  );
  const entityIds = new Set(
    orders.flatMap((order) => (order.site ? [order.site.legal_entity_id] : [])),
  );
  if (entityIds.size === 0 && orders.length === 0) {
    return {
      legalEntityId:
        tenantLegalEntityIds.length === 1 ? tenantLegalEntityIds[0] : null,
      siteId: null,
    };
  }
  if (entityIds.size !== 1) {
    return { legalEntityId: null, siteId: null };
  }
  const siteIds = new Set(orders.flatMap((order) => order.site_id ?? []));
  return {
    legalEntityId: [...entityIds][0],
    siteId: siteIds.size === 1 ? [...siteIds][0] : null,
  };
}

export async function loadOwnedPurchaseInvoices(
  prisma: PrismaService,
  tenantId: string,
  dateFrom: Date,
  dateTo: Date,
): Promise<OwnedPurchaseInvoice[]> {
  const [invoices, entities] = await Promise.all([
    prisma.purchaseInvoice.findMany({
      where: {
        tenant_id: tenantId,
        status: { in: EXPORTABLE_STATUSES },
        invoice_date: buildExportDocumentDateFilter(dateFrom, dateTo),
      },
      select: {
        id: true,
        vendor_invoice_number: true,
        invoice_date: true,
        total_amount: true,
        vendor: { select: { name: true, account_number: true } },
        lines: {
          select: {
            id: true,
            quantity: true,
            unit_price: true,
            tax_rate: true,
            line_total: true,
            purchase_order_item: {
              select: {
                purchase_order: {
                  select: {
                    site_id: true,
                    site: { select: { legal_entity_id: true } },
                  },
                },
              },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: [{ invoice_date: 'asc' }, { id: 'asc' }],
    }),
    prisma.legalEntity.findMany({
      where: { tenant_id: tenantId },
      select: { id: true },
    }),
  ]);
  const entityIds = entities.map((entity) => entity.id);
  return invoices.map((invoice) => ({
    invoice,
    ...resolvePurchaseInvoiceOwner(invoice, entityIds),
  }));
}

function netOf(line: PurchaseInvoiceLineFacts): Prisma.Decimal {
  return line.quantity
    .mul(line.unit_price)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

function blocker(
  invoice: ExportPurchaseInvoice,
  code: AccountingExportBlocker['code'],
  message: string,
): AccountingExportBlocker {
  return {
    code,
    message,
    documentId: invoice.id,
    documentKind: 'PURCHASE_INVOICE',
    documentNumber: invoice.vendor_invoice_number,
  };
}

export function collectBlockersForPurchaseInvoice(
  invoice: ExportPurchaseInvoice,
  rules: AccountingExportAllocationRules,
): AccountingExportBlocker[] {
  const blockers: AccountingExportBlocker[] = [];
  if (!ACCOUNT_PATTERN.test(invoice.vendor.account_number.trim())) {
    blockers.push(
      blocker(
        invoice,
        'MISSING_CREDITOR_ACCOUNT',
        `Vendor ${invoice.vendor.name} has no numeric creditor account.`,
      ),
    );
  }
  if (!rules.purchaseExpenseAccount) {
    blockers.push(
      blocker(
        invoice,
        'MISSING_EXPENSE_ACCOUNT',
        'The export profile has no expense account for incoming bills.',
      ),
    );
  }
  const badRates = new Set(
    invoice.lines
      .map((line) => line.tax_rate.toFixed(2))
      .filter((rate) => !DATEV_INPUT_TAX_KEY_BY_RATE.has(rate)),
  );
  for (const rate of badRates) {
    blockers.push(
      blocker(
        invoice,
        'INVALID_VAT_RATE',
        `VAT rate ${rate}% has no input-tax key in the DATEV export.`,
      ),
    );
  }
  return blockers;
}

/** One credit row per VAT rate: creditor (Konto) against the expense account. */
export function buildPurchaseInvoiceRows(
  invoice: ExportPurchaseInvoice,
  documentDate: string,
  rules: AccountingExportAllocationRules,
): AccountingExportBookingRow[] {
  const expenseAccount = rules.purchaseExpenseAccount ?? '';
  const buckets = new Map<
    string,
    { net: Prisma.Decimal; gross: Prisma.Decimal; lineId: string }
  >();
  for (const line of invoice.lines) {
    const rate = line.tax_rate.toFixed(2);
    const bucket = buckets.get(rate) ?? {
      net: new Prisma.Decimal(0),
      gross: new Prisma.Decimal(0),
      lineId: line.id,
    };
    buckets.set(rate, {
      ...bucket,
      net: bucket.net.plus(netOf(line)),
      gross: bucket.gross.plus(line.line_total),
    });
  }
  return [...buckets.entries()]
    .sort(([left], [right]) => Number(left) - Number(right))
    .map(([rate, bucket]) => ({
      documentId: invoice.id,
      documentKind: 'PURCHASE_INVOICE' as const,
      documentNumber: invoice.vendor_invoice_number,
      documentDate,
      lineId: bucket.lineId,
      polarity: 'H' as const,
      net: bucket.net.toFixed(2),
      tax: bucket.gross.minus(bucket.net).toFixed(2),
      taxRate: rate,
      gross: bucket.gross.toFixed(2),
      debtorAccount: invoice.vendor.account_number.trim(),
      revenueAccount: expenseAccount,
      buKey: DATEV_INPUT_TAX_KEY_BY_RATE.get(rate) ?? null,
      bookingText: `ER ${invoice.vendor_invoice_number}`.slice(0, 60),
    }));
}

export function buildPurchaseInvoiceCandidate(
  owned: OwnedPurchaseInvoice,
  rules: AccountingExportAllocationRules,
): AccountingExportCandidate {
  const { invoice } = owned;
  const blockers = collectBlockersForPurchaseInvoice(invoice, rules);
  const date = invoice.invoice_date.toISOString().slice(0, 10);
  return {
    id: invoice.id,
    kind: 'PURCHASE_INVOICE',
    number: invoice.vendor_invoice_number,
    date,
    siteId: owned.siteId ?? '',
    snapshotHash: computeSnapshotHash({
      id: invoice.id,
      number: invoice.vendor_invoice_number,
      date,
      creditor: invoice.vendor.account_number,
      total: invoice.total_amount.toFixed(2),
      lines: invoice.lines.map((line) => ({
        id: line.id,
        net: netOf(line).toFixed(2),
        rate: line.tax_rate.toFixed(2),
        gross: line.line_total.toFixed(2),
      })),
    }),
    rows:
      blockers.length > 0 ? [] : buildPurchaseInvoiceRows(invoice, date, rules),
    blockers,
    partyName: invoice.vendor.name,
    // Incoming bills reduce what the company earns; shown as a credit like credit notes.
    grossTotal: invoice.total_amount.neg().toFixed(2),
  };
}

/** Candidates of one legal entity; none for profiles without incoming-bill support. */
export async function loadPurchaseInvoiceCandidates(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
  rules: AccountingExportAllocationRules,
): Promise<AccountingExportCandidate[]> {
  if (!rules.supportsPurchaseInvoices) {
    return [];
  }
  const owned = await loadOwnedPurchaseInvoices(
    prisma,
    tenantId,
    dateFrom,
    dateTo,
  );
  return owned
    .filter((entry) => entry.legalEntityId === legalEntityId)
    .map((entry) => buildPurchaseInvoiceCandidate(entry, rules));
}

/** Site ids of the entity's incoming bills in the period (export scope check). */
export async function listPurchaseInvoiceSiteIds(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
): Promise<string[]> {
  const owned = await loadOwnedPurchaseInvoices(
    prisma,
    tenantId,
    dateFrom,
    dateTo,
  );
  return owned.flatMap((entry) =>
    entry.legalEntityId === legalEntityId && entry.siteId ? [entry.siteId] : [],
  );
}

/** Bills that no single legal entity owns would drop out of every export. */
export async function loadUnassignedPurchaseInvoiceBlockers(
  prisma: PrismaService,
  tenantId: string,
  dateFrom: Date,
  dateTo: Date,
): Promise<AccountingExportBlocker[]> {
  const owned = await loadOwnedPurchaseInvoices(
    prisma,
    tenantId,
    dateFrom,
    dateTo,
  );
  return owned
    .filter((entry) => entry.legalEntityId === null)
    .map((entry) => ({
      code: 'MISSING_OWNERSHIP_EVIDENCE' as const,
      message:
        'An incoming bill in the selected period cannot be assigned to one legal entity.',
      documentId: entry.invoice.id,
      documentKind: 'PURCHASE_INVOICE' as const,
      documentNumber: entry.invoice.vendor_invoice_number,
    }));
}
