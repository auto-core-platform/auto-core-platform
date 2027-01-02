import {
  CustomerPaymentMode,
  DiscountType,
  InvoiceStatus,
  InvoiceTaxMode,
  Prisma,
} from '@prisma/client';
import { omitIntakeSnapshot } from '../common/omit-intake-snapshot.js';
import {
  computeInvoiceBalance,
  computeInvoiceCredit,
  derivePaymentState,
  type DecimalInput,
  type InvoiceBalanceCreditNote,
  type InvoiceBalancePayment,
  type InvoiceBalanceWriteOff,
  type InvoicePaymentState,
} from '../finance/receivables/invoice-balance.js';
import {
  summarizeInvoiceDiscount,
  type InvoiceDiscountSummary,
} from './invoice-discount-summary.js';
import {
  discountTakeoverPart,
  type DiscountSource,
  type DiscountTakeover,
} from './invoice-discount-takeover.js';
import { resolveInvoiceMarginSchemeLegalNote } from './invoice-margin-scheme-legal-note.helpers.js';
import { presentPassThrough } from './invoice-pass-through.js';
import {
  computeStandardInvoiceBilledLineAmounts,
  downPaymentLineIds,
  computeStandardInvoiceTaxBreakdown,
  lineNetBeforeGlobalDiscount,
  type InvoiceBilledLineInput,
  type InvoiceSnapshotV2TaxBucket,
  paysImmediately,
  resolveInvoicePaymentTermsText,
} from './invoice-snapshot-v2.js';
import {
  frozenNetsOf,
  isIssuedInvoiceSnapshot,
  type InvoiceSnapshotV3Delivery,
} from './invoice-snapshot-v3.js';
import { collectiveInvoiceDetail } from './collective/collective-invoice-detail.js';

type DraftLineInput = {
  id?: string;
  quantity: Prisma.Decimal | number | string;
  unit_price: Prisma.Decimal | number | string;
  gross_unit_price?: Prisma.Decimal | number | string | null;
  tax_rate: Prisma.Decimal | number | string;
  line_discount_type?: DiscountType | null;
  line_discount_value?: Prisma.Decimal | number | string | null;
  core_value_net?: Prisma.Decimal | number | string | null;
};

type InvoiceResponseWithPrivateFields = {
  snapshot: unknown;
  status?: InvoiceStatus;
  total_gross?: DecimalInput;
  credit_notes?: readonly InvoiceBalanceCreditNote[];
  payments?: readonly InvoiceBalancePayment[];
  write_offs?: readonly InvoiceBalanceWriteOff[];
  draft_number_seq?: unknown;
  idempotency_key?: unknown;
  date_day?: unknown;
  tax_mode?: InvoiceTaxMode | null;
  global_discount_type?: DiscountType | null;
  global_discount_value?: Prisma.Decimal | number | string | null;
  discount_source_invoice_id?: unknown;
  discount_source_invoice?: DiscountSource | null;
  items?: DraftLineInput[];
  customer?: {
    payment_terms_days?: number | null;
    payment_mode?: CustomerPaymentMode | null;
    payment_terms_text?: string | null;
  } | null;
  legal_entity?: {
    country_iso: string;
    payment_terms_days?: number | null;
    payment_terms_text?: string | null;
  } | null;
  pdf_archive_bucket?: unknown;
  pdf_archive_key?: unknown;
  pdf_archive_generation?: unknown;
  pdf_archive_sha256?: unknown;
  pdf_storage_bucket?: unknown;
  pdf_storage_key?: unknown;
};

type PrivateInvoiceResponseField =
  | 'snapshot'
  | 'credit_notes'
  | 'payments'
  | 'write_offs'
  | 'draft_number_seq'
  | 'idempotency_key'
  | 'date_day'
  | 'discount_source_invoice_id'
  | 'discount_source_invoice'
  | 'legal_entity'
  | 'pdf_archive_bucket'
  | 'pdf_archive_key'
  | 'pdf_archive_generation'
  | 'pdf_archive_sha256'
  | 'pdf_storage_bucket'
  | 'pdf_storage_key';

export function isReceivableStatus(status: string | undefined): boolean {
  return status !== InvoiceStatus.DRAFT && status !== InvoiceStatus.CANCELLED;
}

type PaymentTermsSummary = { days: number; text: string };

function toBilledLines(
  items: readonly DraftLineInput[],
): InvoiceBilledLineInput[] {
  return items.map((item, index) => ({
    id: item.id ?? `line-${index}`,
    quantity: new Prisma.Decimal(item.quantity),
    unitPrice: new Prisma.Decimal(item.unit_price),
    grossUnitPrice:
      item.gross_unit_price == null
        ? null
        : new Prisma.Decimal(item.gross_unit_price),
    taxRate: new Prisma.Decimal(item.tax_rate),
    lineDiscountType: item.line_discount_type ?? null,
    lineDiscountValue:
      item.line_discount_value == null
        ? null
        : new Prisma.Decimal(item.line_discount_value),
    coreValueNet:
      item.core_value_net == null
        ? null
        : new Prisma.Decimal(item.core_value_net),
  }));
}

function toGlobalDiscountValue(
  invoice: InvoiceResponseWithPrivateFields,
): Prisma.Decimal | null {
  return invoice.global_discount_value == null
    ? null
    : new Prisma.Decimal(invoice.global_discount_value);
}

/**
 * AUT-3334: per line id, the net before the invoice discount, only where that discount reduced the line. A draft
 * is computed from its lines; an issued invoice only shows what its snapshot froze, so older ones stay as printed.
 */
function netsBeforeInvoiceDiscount(
  invoice: InvoiceResponseWithPrivateFields,
  lines: readonly InvoiceBilledLineInput[],
  netById: ReadonlyMap<string, string>,
): Map<string, string> {
  if (invoice.status !== InvoiceStatus.DRAFT) {
    const frozen = isIssuedInvoiceSnapshot(invoice.snapshot)
      ? invoice.snapshot.items
      : [];
    return new Map(
      frozen.flatMap((item) =>
        item.net_before_invoice_discount
          ? [[item.id, item.net_before_invoice_discount]]
          : [],
      ),
    );
  }
  if (invoice.tax_mode === InvoiceTaxMode.MARGIN_SCHEME) return new Map();
  return new Map(
    lines.flatMap((line) => {
      const before = lineNetBeforeGlobalDiscount(line).toFixed(2);
      return before === netById.get(line.id) ? [] : [[line.id, before]];
    }),
  );
}

/**
 * AUT-2632: per-line net after line and global discount, rounded half-up, from the
 * same function the snapshot builder uses. The web shows these instead of recomputing.
 */
function withItemNetAmounts<T extends DraftLineInput>(
  invoice: InvoiceResponseWithPrivateFields,
  items: readonly T[],
): Array<T & { net_amount: string; net_before_invoice_discount?: string }> {
  const deductions = downPaymentLineIds(invoice.snapshot);
  const lines = toBilledLines(items).map((line) => ({
    ...line,
    discountExempt: deductions.has(line.id),
  }));
  const amounts = computeStandardInvoiceBilledLineAmounts(
    lines,
    invoice.global_discount_type ?? null,
    toGlobalDiscountValue(invoice),
  );
  const frozenNets = frozenNetsOf(invoice.snapshot);
  const netById = new Map(
    lines.map((line) => [
      line.id,
      (
        frozenNets?.get(line.id) ??
        amounts.get(line.id)?.net ??
        new Prisma.Decimal(0)
      )
        .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
        .toFixed(2),
    ]),
  );
  const before = netsBeforeInvoiceDiscount(invoice, lines, netById);
  return items.map((item, index) => {
    const { id } = lines[index];
    const beforeDiscount = before.get(id);
    return {
      ...item,
      net_amount: netById.get(id)!,
      ...(beforeDiscount
        ? { net_before_invoice_discount: beforeDiscount }
        : {}),
    };
  });
}

function itemsWithNetAmounts(
  invoice: InvoiceResponseWithPrivateFields,
  items: readonly DraftLineInput[] | undefined,
): { items?: unknown[]; invoice_discount?: InvoiceDiscountSummary } {
  if (!Array.isArray(items)) return {};
  const withNet = withItemNetAmounts<DraftLineInput>(invoice, items);
  const discount = summarizeInvoiceDiscount(
    withNet.map((item) => ({ ...item, net: item.net_amount })),
  );
  return {
    items: withNet,
    ...(discount ? { invoice_discount: discount } : {}),
  };
}

function resolveDraftTaxBreakdown(
  invoice: InvoiceResponseWithPrivateFields,
): InvoiceSnapshotV2TaxBucket[] | undefined {
  if (
    invoice.status !== InvoiceStatus.DRAFT ||
    invoice.tax_mode === InvoiceTaxMode.MARGIN_SCHEME ||
    !Array.isArray(invoice.items) ||
    invoice.items.length === 0
  ) {
    return undefined;
  }

  const lines = toBilledLines(invoice.items);
  const globalValue = toGlobalDiscountValue(invoice);

  const computed = computeStandardInvoiceTaxBreakdown(
    lines,
    invoice.global_discount_type ?? null,
    globalValue,
  );
  return computed.length > 0 ? computed : undefined;
}

/** AUT-4520: a "sofort" draft is due on its invoice day; issuing sets the same day. */
function immediateDraftDueDate(
  invoice: InvoiceResponseWithPrivateFields & { date?: unknown },
): { due_date?: unknown } {
  return invoice.status === InvoiceStatus.DRAFT &&
    paysImmediately(invoice.customer)
    ? { due_date: invoice.date }
    : {};
}

function draftPaymentDays(
  invoice: InvoiceResponseWithPrivateFields,
): number | null | undefined {
  if (paysImmediately(invoice.customer)) return 0;
  return (
    invoice.customer?.payment_terms_days ??
    invoice.legal_entity?.payment_terms_days
  );
}

function resolveDraftPaymentTerms(
  invoice: InvoiceResponseWithPrivateFields,
): PaymentTermsSummary | undefined {
  const days = draftPaymentDays(invoice);
  if (days === null || days === undefined) {
    return undefined;
  }
  const text = resolveInvoicePaymentTermsText(
    {
      payment_mode: invoice.customer?.payment_mode ?? null,
      payment_terms_text: invoice.customer?.payment_terms_text ?? null,
    },
    invoice.legal_entity ?? {},
    days,
  );
  return { days, text };
}

function resolvePaymentTerms(
  invoice: InvoiceResponseWithPrivateFields,
  snapshot: unknown,
): PaymentTermsSummary | undefined {
  if (isIssuedInvoiceSnapshot(snapshot)) {
    const text = snapshot.payment_terms?.text?.trim();
    if (text) {
      return {
        days: snapshot.payment_terms.days,
        text,
      };
    }
    return undefined;
  }

  return invoice.status === InvoiceStatus.DRAFT
    ? resolveDraftPaymentTerms(invoice)
    : undefined;
}

type OmittedInvoiceSnapshot<T extends InvoiceResponseWithPrivateFields> = Omit<
  T,
  PrivateInvoiceResponseField
> & {
  margin_scheme_legal_note?: string | null;
  rounding_amount?: string;
  paid_amount?: string;
  written_off_amount?: string;
  outstanding_amount?: string;
  credited_amount?: string;
  customer_credit_amount?: string;
  payment_state?: InvoicePaymentState;
  tax_breakdown?: InvoiceSnapshotV2TaxBucket[];
  payment_terms?: PaymentTermsSummary;
  invoice_discount?: InvoiceDiscountSummary;
  discount_takeover?: DiscountTakeover;
  collective_deliveries?: InvoiceSnapshotV3Delivery[];
} & (T extends { items: Array<infer I> }
    ? {
        items: Array<
          I & {
            net_amount: string;
            net_before_invoice_discount?: string;
            delivery_id?: string;
          }
        >;
      }
    : unknown);

/** The VAT table; AUT-4550: money paid for the customer stands apart from it, as on the PDF. */
function resolveVatPresentation(
  invoice: Parameters<typeof resolveDraftTaxBreakdown>[0],
  taxMode: unknown,
  snapshot: Parameters<typeof presentPassThrough>[0] | undefined,
) {
  const issued = snapshot ? presentPassThrough(snapshot) : undefined;
  const isMargin = taxMode === InvoiceTaxMode.MARGIN_SCHEME;
  const taxBreakdown = isMargin
    ? undefined
    : issued
      ? issued.tax_breakdown
      : resolveDraftTaxBreakdown(invoice);
  // `pass_through_total` and `nova_total`, each only where the document has such money.
  const apart = { ...issued };
  delete apart.tax_breakdown;
  return {
    ...(taxBreakdown?.length ? { tax_breakdown: taxBreakdown } : {}),
    ...apart,
  };
}

/** The order row an invoice answer carries along, without its private snapshot (AUT-3915). */
function workshopOrderPart(invoice: object) {
  if (!('workshop_order' in invoice)) return {};
  return { workshop_order: omitIntakeSnapshot(invoice.workshop_order) };
}

export function omitInvoiceSnapshot<T extends InvoiceResponseWithPrivateFields>(
  invoice: T,
): OmittedInvoiceSnapshot<T> {
  const {
    snapshot: _snapshot,
    credit_notes: _creditNotes,
    payments: _payments,
    write_offs: _writeOffs,
    draft_number_seq: _draftNumberSeq,
    idempotency_key: _idempotencyKey,
    date_day: _dateDay,
    discount_source_invoice_id: _discountSourceInvoiceId,
    discount_source_invoice: _discountSourceInvoice,
    legal_entity: _legalEntity,
    pdf_archive_bucket: _pdfArchiveBucket,
    pdf_archive_key: _pdfArchiveKey,
    pdf_archive_generation: _pdfArchiveGeneration,
    pdf_archive_sha256: _pdfArchiveSha256,
    pdf_storage_bucket: _pdfStorageBucket,
    pdf_storage_key: _pdfStorageKey,
    ...response
  } = invoice;
  void [
    _snapshot,
    _draftNumberSeq,
    _idempotencyKey,
    _dateDay,
    _discountSourceInvoiceId,
    _discountSourceInvoice,
    _legalEntity,
    _pdfArchiveBucket,
    _pdfArchiveKey,
    _pdfArchiveGeneration,
    _pdfArchiveSha256,
    _pdfStorageBucket,
    _pdfStorageKey,
  ];

  const marginSchemeLegalNote = resolveInvoiceMarginSchemeLegalNote({
    tax_mode: response.tax_mode,
    snapshot: _snapshot,
  });

  const isIssued = isIssuedInvoiceSnapshot(_snapshot);
  const rounding = isIssued ? _snapshot.rounding_amount : undefined;

  const hasBalanceInputs =
    invoice.total_gross !== undefined &&
    (_creditNotes !== undefined || _payments !== undefined) &&
    isReceivableStatus(invoice.status);

  const balance = hasBalanceInputs
    ? computeInvoiceBalance({
        total_gross: invoice.total_gross!,
        credit_notes: _creditNotes,
        payments: _payments,
        write_offs: _writeOffs,
      })
    : undefined;

  const vat = resolveVatPresentation(
    invoice,
    response.tax_mode,
    isIssued ? _snapshot : undefined,
  );

  const paymentTerms = resolvePaymentTerms(invoice, _snapshot);
  const itemsWithNet = itemsWithNetAmounts(invoice, response.items);

  const result = {
    ...response,
    ...workshopOrderPart(response),
    ...immediateDraftDueDate(invoice),
    ...itemsWithNet,
    ...collectiveInvoiceDetail(invoice, itemsWithNet.items),
    ...(marginSchemeLegalNote
      ? { margin_scheme_legal_note: marginSchemeLegalNote }
      : {}),
    ...(typeof rounding === 'string' ? { rounding_amount: rounding } : {}),
    ...(balance
      ? {
          paid_amount: balance.paid.toFixed(2),
          written_off_amount: balance.writtenOff.toFixed(2),
          outstanding_amount: balance.outstanding.toFixed(2),
          credited_amount: balance.credited.toFixed(2),
          customer_credit_amount: computeInvoiceCredit(balance).toFixed(2),
          payment_state: derivePaymentState(balance),
        }
      : {}),
    ...vat,
    ...discountTakeoverPart(invoice),
    ...(paymentTerms ? { payment_terms: paymentTerms } : {}),
  };
  return result as OmittedInvoiceSnapshot<T>;
}
