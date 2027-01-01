import { ConflictException, HttpException } from '@nestjs/common';
import {
  InvoiceLineKind,
  InvoiceTaxCase,
  InvoiceTaxMode,
  type LegalEntity,
  type LegalEntityAccountingProfile,
  Prisma,
} from '@prisma/client';
import { resolveCustomerDocumentLanguage } from '../../common/i18n/customer-document-language.js';
import { decideEInvoiceIssuance } from '../../e-invoice/e-invoice-issuance.gate.js';
import type { ResolvedAccountingAllocation } from '../../finance/accounting-profile/accounting-profile.types.js';
import type { EInvoiceProfile } from '../../finance/einvoice/einvoice-profile.registry.js';
import { assertNotInLockedFiscalPeriod } from '../../finance/fiscal-lock.helpers.js';
import {
  assertPdfRenderableSnapshot,
  assertPdfRenderableText,
} from '../../pdf-typst/typst-snapshot.js';
import { buildInvoiceDocument } from '../invoice-pdf.document.js';
import { toRenderableInvoiceSnapshot } from '../invoice-snapshot-render.adapter.js';
import {
  accountingMappingIncomplete,
  assertAtHighValueBusinessRecipientUid,
  assertBrandingWriterEnabled,
  assertCustomerComplete,
  assertSellerReady,
  computeInvoiceDates,
  resolveInvoicePaymentTermsDays,
  resolveLineAllocation,
  resolveRefundAllocation,
} from '../invoice-snapshot-v2.helpers.js';
import {
  buildInvoiceSnapshotV2,
  computeStandardInvoiceTotals,
  type InvoiceBilledLineInput,
} from '../invoice-snapshot-v2.js';
import {
  COLLECTIVE_SNAPSHOT_SCHEMA_VERSION,
  type InvoiceSnapshotV3,
  type InvoiceSnapshotV3Delivery,
} from '../invoice-snapshot-v3.js';
import { assertCollectiveMapping } from './collective-invoice-e-invoice.js';
import {
  collectiveReads,
  type CollectiveReads,
} from './collective-invoice-reads.js';
import type {
  CollectiveInvoiceDelivery,
  CollectiveInvoiceInput,
  CollectiveInvoiceLine,
  CollectiveInvoiceProblem,
} from './collective-invoice.types.js';

interface PreparedCollectiveInvoice {
  snapshot: InvoiceSnapshotV3;
  /** Noon UTC of the snapshot date. Store this, never the issue instant: readers take the UTC day. */
  invoiceDate: Date;
  dueDate: Date;
  supplyFrom: Date;
  supplyTo: Date;
  /** By item id. */
  allocations: Map<string, ResolvedAccountingAllocation>;
  logoAssetId: string | null;
  /** Null when the invoice is issued ordinarily. */
  eInvoiceProfile: EInvoiceProfile | null;
}

type Tx = Prisma.TransactionClient;

/** What the checks read and the snapshot needs. */
interface InvoiceFacts {
  seller: LegalEntity;
  totalGross: Prisma.Decimal;
  allocations: Map<string, ResolvedAccountingAllocation>;
  /** By item id, of deposit lines only. */
  refunds: Map<string, ResolvedAccountingAllocation>;
  eInvoiceProfile: EInvoiceProfile | null;
}

type CheckResult =
  | { facts: InvoiceFacts; problems?: undefined }
  | { facts?: undefined; problems: HttpException[] };

const noonUtc = (day: string) => new Date(`${day}T12:00:00.000Z`);

const lastDeliveryDay = ({ deliveries }: CollectiveInvoiceInput) =>
  noonUtc(deliveries[deliveries.length - 1].date);

const billedLine = (line: CollectiveInvoiceLine): InvoiceBilledLineInput => ({
  id: line.itemId,
  quantity: line.quantity,
  unitPrice: line.unitPrice,
  taxRate: line.taxRate,
  lineDiscountType: line.discountType,
  lineDiscountValue: line.discountValue,
  fixedNet: line.net,
});

function categoryParamsOf(
  line: CollectiveInvoiceLine,
  seller: LegalEntity,
  profile: LegalEntityAccountingProfile,
) {
  return {
    invoice: {
      tax_mode: InvoiceTaxMode.STANDARD,
      tax_case: InvoiceTaxCase.DOMESTIC,
      workshop_order_id: null,
    },
    item: {
      tax_rate: line.taxRate,
      line_kind: line.lineKind ?? InvoiceLineKind.STANDARD,
      catalog_item_id: line.catalogItemId,
      revenue_group_id: line.revenueGroupId,
      revenue_group_name: line.revenueGroupName,
    },
    // The group frozen at the handover decides, not the one the part has today.
    catalogItem: null,
    profile,
    seller,
  };
}

type LineAccounts = {
  allocation: ResolvedAccountingAllocation;
  /** AUT-4908: where a later refund of a deposit goes. */
  refund?: ResolvedAccountingAllocation;
};

function accountsOf(
  line: CollectiveInvoiceLine,
  seller: LegalEntity,
  profile: LegalEntityAccountingProfile,
): LineAccounts | null {
  const params = categoryParamsOf(line, seller, profile);
  const allocation = resolveLineAllocation(params);
  const refund = resolveRefundAllocation(params);
  if (!allocation || refund === null) return null;
  return { allocation, ...(refund ? { refund } : {}) };
}

/** One lookup, and at most one problem, per revenue group and VAT rate. */
function resolveAllocations(
  lines: readonly CollectiveInvoiceLine[],
  seller: LegalEntity,
  profile: LegalEntityAccountingProfile,
  problems: HttpException[],
  refunds: Map<string, ResolvedAccountingAllocation>,
): Map<string, ResolvedAccountingAllocation> {
  const byCategory = new Map<string, LineAccounts | null>();
  const allocations = new Map<string, ResolvedAccountingAllocation>();
  lines.forEach((line, index) => {
    const taxRate = line.taxRate.toFixed(2);
    const category = `${line.lineKind ?? ''}|${line.revenueGroupId ?? ''}|${taxRate}`;
    let accounts = byCategory.get(category);
    if (accounts === undefined) {
      accounts = accountsOf(line, seller, profile);
      byCategory.set(category, accounts);
      if (!accounts) {
        problems.push(accountingMappingIncomplete(index, taxRate));
      }
    }
    if (!accounts) return;
    allocations.set(line.itemId, accounts.allocation);
    if (accounts.refund) refunds.set(line.itemId, accounts.refund);
  });
  return allocations;
}

/** The profile of an invoice that must be structured, or a refusal; null for an ordinary one. */
async function decideEInvoiceProfile(
  tx: Tx,
  input: CollectiveInvoiceInput,
  reads: CollectiveReads,
): Promise<EInvoiceProfile | null> {
  const structured = await decideEInvoiceIssuance(
    tx,
    {
      tenantId: input.tenantId,
      legalEntityId: input.legalEntityId,
      customer: input.recipient,
      supplyDate: lastDeliveryDay(input),
      taxMode: InvoiceTaxMode.STANDARD,
      now: input.issueDate,
    },
    await reads.eInvoiceSeller(input.recipient.id),
  );
  return structured?.profile ?? null;
}

/** Runs a step and keeps its refusal; any other error is no answer for the user and goes on. */
async function attempt<T>(
  problems: HttpException[],
  step: () => T | Promise<T>,
): Promise<T | undefined> {
  try {
    return await step();
  } catch (error) {
    if (!(error instanceof HttpException)) throw error;
    problems.push(error);
    return undefined;
  }
}

/**
 * AUT-4908: this invoice has no old-part VAT line. Handover refuses such orders; this is for a payer whose
 * flat-rate farmer flag changed since.
 */
function assertNoAltteilVatDue(
  seller: { country_iso: string },
  { recipient, lines }: CollectiveInvoiceInput,
): void {
  if (seller.country_iso !== 'DE' || recipient.vat_flat_rate_farmer) return;
  const index = lines.findIndex(
    (line) => line.lineKind === 'PART_EXCHANGE' && Number(line.taxRate) === 19,
  );
  if (index === -1) return;
  throw new ConflictException({
    code: 'COLLECTIVE_INVOICE_ALTTEIL_VAT',
    message: 'This collective invoice cannot bill the VAT on the old part.',
    lineNumber: String(index + 1),
  });
}

/**
 * Everything that can refuse the invoice, in the order of an ordinary invoice. Preview and issue
 * both run this list. The official e-invoice rules run only when the invoice is issued.
 */
async function checkCollectiveInvoice(
  tx: Tx,
  input: CollectiveInvoiceInput,
  reads: CollectiveReads,
): Promise<CheckResult> {
  const { recipient, lines } = input;
  const problems: HttpException[] = [];
  const { totalGross } = computeStandardInvoiceTotals(lines.map(billedLine));

  // The issue has checked it under the lock already; the preview learns it only here.
  await attempt(problems, async () =>
    assertNotInLockedFiscalPeriod(input.issueDate, await reads.fiscalLock()),
  );
  await attempt(problems, assertBrandingWriterEnabled);
  // Also checks the payment terms.
  const seller = await attempt(problems, async () => {
    const row = await reads.seller();
    assertSellerReady(row, recipient);
    return row;
  });
  // There is no small-amount exception here: every collective invoice names its recipient.
  await attempt(problems, () => assertCustomerComplete(recipient));
  // Without the seller nothing below can be decided.
  if (!seller) return { problems };
  await attempt(problems, () => assertNoAltteilVatDue(seller, input));
  await attempt(problems, () =>
    assertAtHighValueBusinessRecipientUid({
      seller,
      customer: recipient,
      totalGross,
    }),
  );
  const refunds = new Map<string, ResolvedAccountingAllocation>();
  const allocations = await attempt(problems, async () =>
    resolveAllocations(lines, seller, await reads.profile(), problems, refunds),
  );
  // Undefined after a refusal, which is then in the problems.
  const eInvoiceProfile = await attempt(problems, () =>
    decideEInvoiceProfile(tx, input, reads),
  );
  return problems.length || !allocations || eInvoiceProfile === undefined
    ? { problems }
    : {
        facts: { seller, totalGross, allocations, refunds, eInvoiceProfile },
      };
}

function snapshotDelivery(
  delivery: CollectiveInvoiceDelivery,
): InvoiceSnapshotV3Delivery {
  return {
    id: delivery.id,
    number: delivery.number,
    date: delivery.date,
    sales_order_id: delivery.salesOrderId,
    order_number: delivery.orderNumber,
    ...(delivery.customerOrderNumber
      ? { customer_order_number: delivery.customerOrderNumber }
      : {}),
    ...(delivery.orderingCustomer
      ? { ordering_customer: delivery.orderingCustomer }
      : {}),
  };
}

const lineReferences = ({ unit, partNumber }: CollectiveInvoiceLine) => ({
  ...(unit ? { unit } : {}),
  ...(partNumber ? { part_number: partNumber } : {}),
});

/**
 * An invoice that cannot be printed must not get a number. Only seller and recipient can still be
 * corrected, so only their characters are refused; a frozen line prints a substitute.
 */
function assertPrintable(
  { tenantId, invoiceId }: CollectiveInvoiceInput,
  snapshot: InvoiceSnapshotV3,
): void {
  assertPdfRenderableText([snapshot.seller, snapshot.customer]);
  const renderable = toRenderableInvoiceSnapshot(snapshot, null, invoiceId);
  if (!renderable) throw new Error('Collective snapshot is not renderable.');
  const { branding } = renderable;
  const document = buildInvoiceDocument(
    {
      ...renderable,
      // The logo bytes are not available here and play no part in this check.
      ...(branding ? { branding: { ...branding, logo: null } } : {}),
    },
    { tenantId },
  );
  assertPdfRenderableSnapshot(tenantId, document.snapshot);
}

async function buildCollectiveInvoice(
  input: CollectiveInvoiceInput,
  { seller, totalGross, allocations, refunds, eInvoiceProfile }: InvoiceFacts,
  reads: CollectiveReads,
): Promise<PreparedCollectiveInvoice> {
  const { legalEntityId, recipient, lines, timeZone } = input;
  const { supplyFrom, supplyTo, dueDate } = computeInvoiceDates(
    {
      date: input.issueDate,
      supply_date_from: noonUtc(input.deliveries[0].date),
      supply_date_to: lastDeliveryDay(input),
      due_date_manual: false,
    },
    resolveInvoicePaymentTermsDays(recipient, seller),
    timeZone,
  );
  const branding = await reads.branding();
  const documentLocale = resolveCustomerDocumentLanguage(
    recipient,
    await reads.tenantLocale(),
  );
  const base = buildInvoiceSnapshotV2({
    invoice: {
      tax_mode: InvoiceTaxMode.STANDARD,
      total_gross: totalGross,
      global_discount_type: null,
      global_discount_value: null,
      global_discount_target_gross: null,
      date: input.issueDate,
      due_date: dueDate,
      supply_date_from: supplyFrom,
      supply_date_to: supplyTo,
      notes: null,
      show_parts_discount: recipient.show_parts_discount,
      customer: recipient,
      vehicle: null,
      items: [],
    },
    seller,
    siteId: input.siteId,
    legalEntityId,
    lineAllocations: lines.map((line) => ({
      ...billedLine(line),
      description: line.description,
      revenueGroupName: line.revenueGroupName,
      accountingAllocation: allocations.get(line.itemId)!,
      ...(line.lineKind ? { lineKind: line.lineKind } : {}),
      ...(line.linkedItemId ? { linkedLineId: line.linkedItemId } : {}),
      ...(refunds.has(line.itemId)
        ? { refundAllocation: refunds.get(line.itemId) }
        : {}),
      references: lineReferences(line),
    })),
    branding,
    committedAt: input.committedAt,
    documentLocale,
    timeZone,
  });
  const snapshot: InvoiceSnapshotV3 = {
    ...base,
    schema_version: COLLECTIVE_SNAPSHOT_SCHEMA_VERSION,
    origin: 'COLLECTIVE_COUNTER',
    billing_month: input.billingMonth,
    billing_time_zone: timeZone,
    source_fingerprint: input.sourceFingerprint,
    deliveries: input.deliveries.map(snapshotDelivery),
    items: base.items.map((item, index) => ({
      ...item,
      delivery_id: lines[index].deliveryId,
      delivery_line_id: lines[index].deliveryLineId,
    })),
  };
  assertPrintable(input, snapshot);
  return {
    snapshot,
    invoiceDate: noonUtc(snapshot.date),
    dueDate,
    supplyFrom,
    supplyTo,
    allocations,
    logoAssetId: branding.logo?.asset_id ?? null,
    eInvoiceProfile,
  };
}

/** The refusal as the preview shows it. A refusal without a code is a programming error. */
function problemOf(error: HttpException): CollectiveInvoiceProblem {
  const body = error.getResponse();
  const { code, missingFields, lineNumber, taxRate } = (
    typeof body === 'object' ? body : {}
  ) as Partial<CollectiveInvoiceProblem>;
  if (typeof code !== 'string') throw error;
  return {
    code,
    ...(missingFields ? { missingFields } : {}),
    ...(lineNumber ? { lineNumber } : {}),
    ...(taxRate ? { taxRate } : {}),
  };
}

const readsOf = (tx: Tx, input: CollectiveInvoiceInput, lockLogo: boolean) =>
  collectiveReads(tx, {
    tenantId: input.tenantId,
    legalEntityId: input.legalEntityId,
    customerIds: [input.recipient.id],
    resolvedAt: input.committedAt,
    lockLogo,
  });

/**
 * For the preview: every reason why the invoice cannot be issued now. Reads only, no locks. A caller that checks many
 * invoices of one company passes the same `reads` to all of them.
 */
export async function collectCollectiveInvoiceProblems(
  tx: Tx,
  input: CollectiveInvoiceInput,
  reads: CollectiveReads = readsOf(tx, input, false),
): Promise<CollectiveInvoiceProblem[]> {
  const { facts, problems = [] } = await checkCollectiveInvoice(
    tx,
    input,
    reads,
  );
  if (facts) {
    await attempt(problems, () => assertIssuable(input, facts, reads));
  }
  return problems.map(problemOf);
}

/** The same documents as at the issue, so text that cannot be printed and gaps of the e-invoice show here too. */
async function assertIssuable(
  input: CollectiveInvoiceInput,
  facts: InvoiceFacts,
  reads: CollectiveReads,
): Promise<void> {
  const { snapshot, eInvoiceProfile } = await buildCollectiveInvoice(
    input,
    facts,
    reads,
  );
  if (!eInvoiceProfile) return;
  const seller = await reads.eInvoiceSeller(input.recipient.id);
  assertCollectiveMapping(input, snapshot, eInvoiceProfile, seller);
}

/**
 * For the issue, under the caller's locks and before a number is taken. Throws the first problem. The e-invoice
 * preflight runs without locks and passes `lockLogo: false`.
 */
export async function prepareCollectiveInvoice(
  tx: Tx,
  input: CollectiveInvoiceInput,
  { lockLogo = true }: { lockLogo?: boolean } = {},
): Promise<PreparedCollectiveInvoice> {
  // Always read here, never shared with a preview.
  const reads = readsOf(tx, input, lockLogo);
  const checked = await checkCollectiveInvoice(tx, input, reads);
  if (!checked.facts) throw checked.problems[0];
  return buildCollectiveInvoice(input, checked.facts, reads);
}
