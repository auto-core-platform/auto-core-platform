import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  CostBearer,
  InvoiceStatus,
  InvoiceTaxMode,
  PaymentStatus,
  Prisma,
  type InvoiceItem,
} from '@prisma/client';
import {
  loadTenantDefaultLocale,
  resolveCustomerDocumentLanguage,
} from '../common/i18n/customer-document-language.js';
import { createPdfTranslator } from '../common/i18n/pdf-i18n.js';
import { isInvoiceSnapshotV2 } from './invoice-snapshot-v2.validation.js';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';

/** AUT-3338: the order a down payment belongs to. */
export type DownPaymentSource =
  | { sales_order_id: string }
  | { workshop_order_id: string }
  | { vehicle_sale_id: string };

/** What the final invoice keeps about each deducted down payment. */
export type DeductedDownPayment = {
  line_id: string;
  number: string;
  date: string;
  net: string;
  tax: string;
};

export const DOWN_PAYMENT_DEDUCTED_ELSEWHERE =
  'DOWN_PAYMENT_DEDUCTED_ELSEWHERE';
export const DOWN_PAYMENT_UNPAID = 'DOWN_PAYMENT_UNPAID';
export const DOWN_PAYMENT_EXCEEDS_TOTAL = 'DOWN_PAYMENT_EXCEEDS_TOTAL';
export const DOWN_PAYMENT_E_INVOICE_UNSUPPORTED =
  'DOWN_PAYMENT_E_INVOICE_UNSUPPORTED';

/** Payments that put money on a down payment invoice, or may still do. */
export const DOWN_PAYMENT_MONEY_STATUSES = [
  PaymentStatus.SETTLED,
  PaymentStatus.SETTLED_EXTERNAL,
  PaymentStatus.PENDING,
  PaymentStatus.UNKNOWN,
];

export function receivedMoney(
  payments: readonly { amount: Prisma.Decimal }[],
): Prisma.Decimal {
  return payments.reduce(
    (total, payment) => total.add(payment.amount),
    new Prisma.Decimal(0),
  );
}

/** Down payments that no live invoice has deducted yet and that were not taken back. */
export function openDownPaymentWhere(
  tenantId: string,
  source: DownPaymentSource,
): Prisma.InvoiceDownPaymentWhereInput {
  return {
    tenant_id: tenantId,
    ...source,
    invoice: {
      fully_credited_at: null,
      status: { not: InvoiceStatus.CANCELLED },
    },
    OR: [
      { settled_invoice_id: null },
      { settled_invoice: { fully_credited_at: { not: null } } },
    ],
  };
}

const DOWN_PAYMENT_INCLUDE = {
  invoice: {
    include: {
      items: { orderBy: { position: 'asc' } },
      credit_notes: {
        where: { status: 'FINALIZED' },
        select: { id: true },
      },
    },
  },
} satisfies Prisma.InvoiceDownPaymentInclude;

type OpenDownPayment = Prisma.InvoiceDownPaymentGetPayload<{
  include: typeof DOWN_PAYMENT_INCLUDE;
}>;

export const DOWN_PAYMENT_ALREADY_DEDUCTED = 'DOWN_PAYMENT_ALREADY_DEDUCTED';
export const DOWN_PAYMENT_MISMATCH = 'DOWN_PAYMENT_MISMATCH';

/** A down payment that a live final invoice deducts cannot be credited: that invoice would keep the deduction. */
export async function assertDownPaymentNotDeducted(
  db: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
): Promise<void> {
  const deducted = await db.invoiceDownPayment.findFirst({
    where: {
      tenant_id: tenantId,
      invoice_id: invoiceId,
      settled_invoice: { fully_credited_at: null },
    },
    select: { id: true },
  });
  if (!deducted) return;
  throw new ConflictException({
    code: DOWN_PAYMENT_ALREADY_DEDUCTED,
    message:
      'This down payment is deducted on a final invoice. Cancel the final invoice first.',
  });
}

/** A down payment with another tax mode than the final invoice would be deducted with the wrong VAT. */
function assertSameTaxMode(
  open: OpenDownPayment[],
  taxMode: InvoiceTaxMode,
): void {
  const other = open.find(({ invoice }) => invoice.tax_mode !== taxMode);
  if (!other) return;
  throw new ConflictException({
    code: DOWN_PAYMENT_MISMATCH,
    message: `Cancel the down payment invoice ${other.invoice.invoice_number} first: the sale is now taxed differently.`,
    number: other.invoice.invoice_number,
  });
}

/** Only fully paid down payments are deducted; anything else must be cancelled first. */
function assertDeductible(open: OpenDownPayment[], customerId: string): void {
  const blocking = open.find(
    ({ invoice }) =>
      invoice.status !== InvoiceStatus.PAID ||
      invoice.credit_notes.length > 0 ||
      invoice.customer_id !== customerId,
  );
  if (!blocking) return;
  throw new ConflictException({
    code: DOWN_PAYMENT_UNPAID,
    message: `Cancel the down payment invoice ${blocking.invoice.invoice_number} first: it is not fully paid by this customer.`,
    number: blocking.invoice.invoice_number,
  });
}

/** The frozen amounts of one line of a down payment invoice; `gross` is the money it asked for. */
function frozenLine(downPayment: OpenDownPayment, item: InvoiceItem) {
  const { snapshot } = downPayment.invoice;
  if (!isInvoiceSnapshotV2(snapshot)) {
    throw new Error('Down payment invoice has no snapshot.');
  }
  const frozen = snapshot.items.find((line) => line.id === item.id)!;
  const gross = item.gross_unit_price ?? new Prisma.Decimal(frozen.gross);
  const margin = downPayment.invoice.tax_mode === InvoiceTaxMode.MARGIN_SCHEME;
  const net = margin ? gross : new Prisma.Decimal(frozen.net);
  return {
    date: snapshot.date,
    gross,
    /** Line amount: the gross price on a margin document, which shows no VAT. */
    net,
    tax: gross.sub(net),
    marginTax: new Prisma.Decimal(snapshot.margin?.margin_tax ?? 0),
  };
}

export type AppliedDownPayments = {
  items: InvoiceItem[];
  totals: {
    total_net: Prisma.Decimal;
    total_tax: Prisma.Decimal;
    total_gross: Prisma.Decimal;
  };
  deducted: DeductedDownPayment[];
  /** Margin VAT the down payments already carried. */
  marginTax: Prisma.Decimal;
};

type FinalInvoice = {
  id: string;
  customer_id: string;
  cost_bearer?: CostBearer | null;
  tax_mode: InvoiceTaxMode;
  total_net: Prisma.Decimal;
  total_tax: Prisma.Decimal;
  total_gross: Prisma.Decimal;
  items: InvoiceItem[];
  customer: Parameters<typeof resolveCustomerDocumentLanguage>[0];
};

async function deductionWording(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoice: FinalInvoice,
) {
  const locale = resolveCustomerDocumentLanguage(
    invoice.customer,
    await loadTenantDefaultLocale(tx, tenantId),
  );
  const t = createPdfTranslator(locale);
  const amount = new Intl.NumberFormat(locale === 'de' ? 'de-AT' : 'en-IE', {
    style: 'currency',
    currency: 'EUR',
  });
  const date = (iso: string) =>
    locale === 'de' ? iso.split('-').reverse().join('.') : iso;
  return (line: ReturnType<typeof frozenLine>, number: string): string =>
    invoice.tax_mode === InvoiceTaxMode.MARGIN_SCHEME
      ? t('invoice.downPaymentMarginDeduction', {
          number,
          date: date(line.date),
        })
      : t('invoice.downPaymentDeduction', {
          number,
          date: date(line.date),
          net: amount.format(line.net.toNumber()),
          tax: amount.format(line.tax.toNumber()),
        });
}

/**
 * AUT-4724: with nothing left to pay, no net or VAT stays behind from the cent of a gross-price rounding.
 * Larger amounts are a real VAT difference and stay.
 */
function settledTotals(
  totals: AppliedDownPayments['totals'],
  taxMode: InvoiceTaxMode,
): AppliedDownPayments['totals'] {
  const cent = (value: Prisma.Decimal) => value.abs().lte('0.02');
  const rounding =
    taxMode === InvoiceTaxMode.STANDARD &&
    totals.total_gross.isZero() &&
    cent(totals.total_net) &&
    cent(totals.total_tax);
  if (!rounding) return totals;
  const zero = new Prisma.Decimal(0);
  return { ...totals, total_net: zero, total_tax: zero };
}

/**
 * Puts one negative line per paid down payment on the invoice that bills the order, lowers its totals and links the
 * down payments to it. Runs inside the issuing transaction, before the snapshot; null when there is nothing to deduct.
 */
export async function applyDownPayments(
  tx: Prisma.TransactionClient,
  tenantId: string,
  input: {
    source: DownPaymentSource;
    invoice: FinalInvoice;
    eInvoice?: boolean;
  },
): Promise<AppliedDownPayments | null> {
  const { invoice } = input;
  // Warranty and goodwill invoices go to a third party; the customer's money stays with the customer's invoice.
  if (invoice.cost_bearer && invoice.cost_bearer !== CostBearer.CUSTOMER) {
    return null;
  }
  const load = () =>
    tx.invoiceDownPayment.findMany({
      where: openDownPaymentWhere(tenantId, input.source),
      include: DOWN_PAYMENT_INCLUDE,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  let open = await load();
  if (open.length > 0) {
    // A credit note locks the invoice it corrects: take the same row locks, then read again.
    await tx.invoice.updateMany({
      where: {
        tenant_id: tenantId,
        id: { in: open.map((row) => row.invoice_id) },
      },
      data: { updatedAt: new Date() },
    });
    open = await load();
  }
  if (open.length === 0) return null;
  assertDeductible(open, invoice.customer_id);
  assertSameTaxMode(open, invoice.tax_mode);
  if (input.eInvoice) {
    throw new UnprocessableEntityException({
      code: DOWN_PAYMENT_E_INVOICE_UNSUPPORTED,
      message: 'An invoice with a down payment cannot be an e-invoice yet.',
    });
  }

  const wording = await deductionWording(tx, tenantId, invoice);
  let position = Math.max(-1, ...invoice.items.map((item) => item.position));
  const items = [...invoice.items];
  const deducted: DeductedDownPayment[] = [];
  let { total_net, total_tax, total_gross } = invoice;
  let marginTax = new Prisma.Decimal(0);

  for (const downPayment of open) {
    const number = downPayment.invoice.invoice_number!;
    for (const source of downPayment.invoice.items) {
      const line = frozenLine(downPayment, source);
      position += 1;
      const created = await tx.invoiceItem.create({
        data: {
          tenant_id: tenantId,
          invoice_id: invoice.id,
          description: wording(line, number),
          quantity: new Prisma.Decimal(1),
          unit_price: line.net.negated(),
          gross_unit_price: line.gross.negated(),
          line_total: line.net.negated(),
          tax_rate: source.tax_rate,
          tax_reason: source.tax_reason,
          revenue_group_name: source.revenue_group_name,
          revenue_group_id: source.revenue_group_id,
          position,
        },
      });
      items.push(created);
      deducted.push({
        line_id: created.id,
        number,
        date: line.date,
        net: line.net.toFixed(2),
        tax: line.tax.toFixed(2),
      });
      total_net = total_net.sub(line.net);
      total_tax = total_tax.sub(line.tax);
      total_gross = total_gross.sub(line.gross);
    }
    const share = frozenLine(
      downPayment,
      downPayment.invoice.items[0],
    ).marginTax;
    marginTax = marginTax.add(share);
    // Margin rows carry their VAT beside a gross line: move it from net to tax.
    total_net = total_net.add(share);
    total_tax = total_tax.sub(share);
    await tx.invoiceDownPayment.updateMany({
      where: { id: downPayment.id, tenant_id: tenantId },
      data: { settled_invoice_id: invoice.id },
    });
  }

  if (total_gross.lt(0)) {
    throw new ConflictException({
      code: DOWN_PAYMENT_EXCEEDS_TOTAL,
      message:
        'The down payments are higher than the invoice. Cancel one and request the right amount.',
    });
  }
  const totals = settledTotals(
    { total_net, total_tax, total_gross },
    invoice.tax_mode,
  );
  await tx.invoice.updateMany({
    where: { id: invoice.id, tenant_id: tenantId },
    data: totals,
  });
  return { items, totals, deducted, marginTax };
}

/** The invoice as it is billed: with the deduction lines and the lower totals. */
export function withDownPayments<T extends object>(
  invoice: T,
  applied: AppliedDownPayments | null,
) {
  return applied
    ? { ...invoice, ...applied.totals, items: applied.items }
    : invoice;
}

/** A down payment over the whole order leaves nothing to pay, so the final invoice is paid. */
export async function markPaidWhenPrepaid(
  tx: Prisma.TransactionClient,
  input: { tenantId: string; invoiceId: string; from: InvoiceStatus },
  applied: AppliedDownPayments | null,
): Promise<void> {
  if (!applied?.totals.total_gross.isZero()) return;
  await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
    id: input.invoiceId,
    tenantId: input.tenantId,
    from: input.from,
    to: InvoiceStatus.PAID,
    conflictMessage: 'Invoice was already transitioned by another request',
  });
}

type DownPaymentSnapshot = {
  down_payment?: boolean;
  down_payments?: { number: string }[];
};

/** A down payment invoice, or a final invoice that deducted one. */
export function carriesDownPayments(snapshot: DownPaymentSnapshot): boolean {
  return !!snapshot.down_payment || !!snapshot.down_payments?.length;
}

/** A down payment this invoice deducts that was cancelled since, or is no longer fully paid. */
export async function hasCancelledDownPayment(
  db: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
): Promise<boolean> {
  const cancelled = await db.invoiceDownPayment.findFirst({
    where: {
      tenant_id: tenantId,
      settled_invoice_id: invoiceId,
      invoice: {
        OR: [
          { status: { not: InvoiceStatus.PAID } },
          { fully_credited_at: { not: null } },
          { credit_notes: { some: { status: 'FINALIZED' } } },
        ],
      },
    },
    select: { id: true },
  });
  return cancelled !== null;
}

/** Restoring a credited invoice must not deduct a down payment that another invoice took over meanwhile. */
export async function restoreCreditedDownPaymentInvoice(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
  snapshot: DownPaymentSnapshot,
): Promise<void> {
  const deducted = new Set(snapshot.down_payments?.map((line) => line.number));
  if (deducted.size > 0) {
    const held = await tx.invoiceDownPayment.findMany({
      where: { tenant_id: tenantId, settled_invoice_id: invoiceId },
      select: { invoice_id: true },
    });
    if (held.length < deducted.size) {
      throw new ConflictException({
        code: DOWN_PAYMENT_DEDUCTED_ELSEWHERE,
        message:
          'A down payment of this invoice is deducted on a newer invoice. The credit note cannot be reversed.',
      });
    }
    // A credit note locks the invoice it corrects: take the same row locks, then check.
    await tx.invoice.updateMany({
      where: {
        tenant_id: tenantId,
        id: { in: held.map((row) => row.invoice_id) },
      },
      data: { updatedAt: new Date() },
    });
    if (await hasCancelledDownPayment(tx, tenantId, invoiceId)) {
      throw new ConflictException({
        code: 'CREDIT_NOTE_REVERSAL_DOWN_PAYMENT_CANCELLED',
        message:
          'A down payment of this invoice is cancelled or unpaid. Reverse its credit note and pay it first.',
      });
    }
  }
  await tx.invoice.updateMany({
    where: { id: invoiceId, tenant_id: tenantId },
    data: { fully_credited_at: null },
  });
}
