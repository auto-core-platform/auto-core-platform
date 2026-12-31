import { orderItemsBySnapshot } from '../sales/helpers/invoice-item-snapshot-order.js';
import { INVOICE_ITEM_LINE_ORDER } from '../sales/helpers/document-line-order.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  CreditNoteStatus,
  InvoiceStatus,
  InvoiceTaxMode,
  Prisma,
  type InvoiceOrigin,
  type CreditNote,
  type CreditNoteItem,
  type Invoice,
} from '@prisma/client';
import { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { releaseFullyCreditedInvoice } from '../workshop/workshop-order-rebilling.helpers.js';
import {
  assertDownPaymentNotDeducted,
  carriesDownPayments,
} from '../invoices/down-payment-settlement.js';
import { recordCreditNoteAudit } from './credit-note-audit.js';
import { buildCreditNoteListWhere } from './credit-note-list-cursor.js';
import {
  parsePositiveListInt,
  resolveListLimit,
} from '../common/list-cursor/index.js';
import {
  LONG_TRANSACTION,
  runWithTransactionRetry,
} from '../common/prisma/run-with-transaction-retry.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import {
  lockFinanceSettings,
  lockFinanceSettingsAndAssertOpen,
} from '../finance/fiscal-lock.helpers.js';
import type { InvoiceSnapshotV2TaxBucket } from '../invoices/invoice-snapshot-v2.js';
import {
  isIssuedInvoiceSnapshot,
  type IssuedInvoiceSnapshot,
} from '../invoices/invoice-snapshot-v3.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  lockLegalEntityAndAssertActive,
  lockSitesAndAssertActive,
} from '../site/document-retarget.helpers.js';
import { assertSiteReadAccess } from '../site/site.authorization.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  allocateCreditLineAmounts,
  allocateCreditNetAmount,
  computeRemainingLineBalances,
  type AllocatedLineAmounts,
  type LineBalance,
  type OriginalLineSnapshot,
  type PriorCreditLine,
} from './credit-note-allocation.js';
import {
  assertCreditCause,
  assertWholeRestCredited,
} from './credit-note-billing-error.js';
import {
  collectiveFinalizeLock,
  loadReleasedDeliveries,
  type CollectiveCreditLock,
} from './credit-note-deliveries.js';
import { proposeCreditDiscount } from './credit-note-discount-proposal.js';
import { CREDIT_NOTE_RETRY } from './credit-note-transaction.js';
import {
  calendarDateInTimeZone,
  DEFAULT_INVOICE_TIME_ZONE,
  parseCalendarDateInTimeZone,
  resolveSiteTimeZone,
} from '../sales/helpers/invoice-number.helpers.js';
import {
  assertCreditNoteReadAccess,
  assertCreditNoteWriteRole,
} from './credit-note-read-access.js';
import { loadStockReturnLines } from './credit-note-stock-return.js';
import {
  parseCreditNetAmount,
  parseCreditQuantity,
} from './credit-note-quantity.js';
import { resolveDocumentLanguage } from '../common/i18n/locale-resolution.js';
import { customerLabel } from '../search/providers/search-format.js';
import { assertPdfRenderableText } from '../pdf-typst/typst-snapshot.js';
import { generateCreditNoteNumber } from './credit-note-number.helpers.js';
import {
  type EInvoicePreflight,
  openEInvoiceCommit,
} from '../e-invoice/e-invoice-commit.js';
import {
  EInvoiceIssuanceService,
  type EInvoicePreparedCandidate,
  isEInvoiceActive,
} from '../e-invoice/e-invoice-issuance.service.js';
import {
  creditNoteCandidate,
  creditNoteCorrection,
  withStructuredFacts,
} from './credit-note-e-invoice.js';
import { CreditNotePdfService } from './credit-note-pdf.service.js';
import { hashCreditNoteFinalizeRequest } from './credit-note-request-hash.js';
import {
  buildCreditNoteLineSnapshot,
  buildCreditNoteSnapshot,
  creditNonRevenueTotal,
  computeCreditNoteTaxSummary,
  extractOriginalLineSnapshots,
  isMarginSchemeSnapshot,
  applyOriginalLineSigns,
  originalLineSigns,
} from './credit-note-snapshot.js';
import {
  assertCreditRefundsMoney,
  isFullyPrepaid,
  assertCreditWithinInvoiceTotals,
  assertCreditLeavesWriteOff,
} from './credit-note-limits.js';
import {
  assertMarginDraftLines,
  resolveMarginCredit,
} from './credit-note-margin.js';
import type {
  CreateCreditNoteDto,
  DistributeCreditDiscountDto,
  CreditNoteListQueryDto,
  FinalizeCreditNoteDto,
  UpdateCreditNoteDto,
  VoidCreditNoteDto,
} from './dto/credit-note.dto.js';
import { creditNoteStale } from '../common/errors/invoice-state-errors.js';
import { withIdTieBreak } from '../common/utils/stable-order-by.js';
import { syncSaleNovaStatus } from '../vehicle-stock/lines/vehicle-sale-nova.credit.js';
import { findAuditActorId } from '../vehicle-stock/vehicle-sale.audit.js';

type CreditNoteWithItems = CreditNote & { items: CreditNoteItem[] };

/** Without the invoice only for a down payment, which is never a collective invoice. */
type CreditNoteToIssue = CreditNoteWithItems & {
  original_invoice?: { origin: InvoiceOrigin | null };
};

type DraftLineInput = {
  originalItemId: string;
  quantity: Prisma.Decimal;
  /** Net amount of an amount-only credit (price reduction); quantity is zero then. */
  netAmount?: Prisma.Decimal;
};

/** Rebuilds the draft line of a stored item; amount credits keep their net amount in the line snapshot. */
function toDraftLine(item: CreditNoteItem): DraftLineInput {
  const amount = (item.snapshot as { credit_amount_net?: string } | null)
    ?.credit_amount_net;
  return {
    originalItemId: item.original_invoice_item_id,
    quantity: item.quantity,
    ...(amount ? { netAmount: new Prisma.Decimal(amount) } : {}),
  };
}

const ELIGIBLE_INVOICE_STATUSES: InvoiceStatus[] = [
  InvoiceStatus.FINALIZED,
  InvoiceStatus.ISSUED,
  InvoiceStatus.PAID,
];

function toPriorCreditLine(item: CreditNoteItem): PriorCreditLine {
  const snapshot = item.snapshot as {
    net?: string;
    tax?: string;
    gross?: string;
  } | null;
  return {
    originalItemId: item.original_invoice_item_id,
    quantity: item.quantity.abs(),
    net: new Prisma.Decimal(snapshot?.net ?? 0).abs(),
    tax: new Prisma.Decimal(snapshot?.tax ?? 0).abs(),
    gross: new Prisma.Decimal(snapshot?.gross ?? 0).abs(),
  };
}

function requireCreditNoteReason(reason: string | null | undefined): string {
  const trimmed = reason?.trim() ?? '';
  if (trimmed.length === 0) {
    throw new BadRequestException({
      code: 'CREDIT_NOTE_REASON_REQUIRED',
      message: 'A credit note requires a reason.',
    });
  }
  // Printed on the document and frozen with it: refused while it can still be changed (422).
  assertPdfRenderableText(trimmed);
  return trimmed;
}

@Injectable()
export class CreditNotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly creditNotePdfService: CreditNotePdfService,
    private readonly domainEventStore: DomainEventStoreService,
    private readonly eInvoiceIssuance: EInvoiceIssuanceService,
  ) {}

  /** The issued invoice a credit note may be written for, checked for write access. */
  private async loadCreditableInvoice(invoiceId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const invoice = await this.loadOriginalInvoice(tenantId, invoiceId);
    await this.assertCreditWriteAccess(tenantId, invoice.site_id!);
    const originalSnapshot = this.assertCreditableOriginal(invoice);
    if (originalSnapshot.down_payment) {
      await assertDownPaymentNotDeducted(this.prisma, tenantId, invoiceId);
    }
    return { tenantId, invoice, originalSnapshot };
  }

  /**
   * `onCreated` runs in the transaction that creates the draft, so a caller can tie its own
   * state change to it: when it throws, no draft is left behind (AUT-2952).
   */
  async createFromInvoice(
    invoiceId: string,
    dto: CreateCreditNoteDto,
    onCreated?: (
      tx: Prisma.TransactionClient,
      creditNoteId: string,
    ) => Promise<void>,
  ) {
    const reason = requireCreditNoteReason(dto.reason);
    const { tenantId, invoice, originalSnapshot } =
      await this.loadCreditableInvoice(invoiceId);
    assertCreditCause(invoice.origin, dto);
    const { priorCredits, totals, itemPayloads } = await this.prepareDraft(
      tenantId,
      invoice,
      originalSnapshot,
      dto,
    );

    const timeZone = await resolveSiteTimeZone(
      this.prisma,
      tenantId,
      invoice.site_id,
    );
    const creditDate = this.parseCreditDate(dto.date, timeZone);

    const creditNote = await this.prisma.$transaction(async (tx) => {
      await this.assertCreditDatesAllowed(
        tx,
        tenantId,
        creditDate,
        originalSnapshot.date,
        timeZone,
        invoice.legal_entity_id,
      );

      const created = await this.createDraftRow(tx, {
        tenantId,
        invoice,
        creditDate,
        reason,
        billingError: dto.billingError,
        totals,
        itemPayloads,
        timeZone,
      });
      await onCreated?.(tx, created.id);
      return created;
    });

    return this.serializeCreditNote(
      creditNote,
      originalSnapshot,
      priorCredits,
      timeZone,
    );
  }

  private async createDraftRow(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      invoice: Invoice;
      creditDate: Date;
      reason: string;
      billingError?: boolean;
      totals: {
        net: Prisma.Decimal;
        tax: Prisma.Decimal;
        gross: Prisma.Decimal;
      };
      itemPayloads: {
        originalItemId: string;
        quantity: Prisma.Decimal;
        snapshot: unknown;
      }[];
      timeZone: string;
    },
  ) {
    const { tenantId, invoice, totals } = input;
    const created = await tx.creditNote.create({
      data: {
        tenant_id: tenantId,
        original_invoice_id: invoice.id,
        site_id: invoice.site_id!,
        legal_entity_id: invoice.legal_entity_id!,
        status: CreditNoteStatus.DRAFT,
        date: input.creditDate,
        reason: input.reason,
        billing_error: input.billingError ?? false,
        total_net: totals.net,
        total_tax: totals.tax,
        total_gross: totals.gross,
        items: {
          create: input.itemPayloads.map((item) => ({
            tenant_id: tenantId,
            original_invoice_item_id: item.originalItemId,
            quantity: item.quantity,
            snapshot: item.snapshot as Prisma.InputJsonValue,
          })),
        },
      },
      include: { items: true },
    });
    await recordCreditNoteAudit(tx, {
      before: null,
      after: created,
      timeZone: input.timeZone,
    });
    return created;
  }

  /**
   * AUT-4689: credits what is left of a down payment invoice, finalized, inside the transaction that cancels its
   * order: both happen or neither. The caller holds the invoice row lock.
   */
  async creditDownPaymentInTransaction(
    tx: Prisma.TransactionClient,
    input: { tenantId: string; invoiceId: string; reason: string },
  ): Promise<string> {
    const { tenantId } = input;
    const invoice = await this.loadOriginalInvoice(
      tenantId,
      input.invoiceId,
      tx,
    );
    await this.assertCreditWriteAccess(tenantId, invoice.site_id!);
    const originalSnapshot = this.assertCreditableOriginal(invoice);
    const { totals, itemPayloads } = await this.prepareDraft(
      tenantId,
      invoice,
      originalSnapshot,
      { mode: 'FULL' },
      tx,
    );
    const timeZone = await resolveSiteTimeZone(tx, tenantId, invoice.site_id);
    const draft = await this.createDraftRow(tx, {
      tenantId,
      invoice,
      creditDate: this.parseCreditDate(
        calendarDateInTimeZone(new Date(), timeZone),
        timeZone,
      ),
      reason: requireCreditNoteReason(input.reason),
      totals,
      itemPayloads,
      timeZone,
    });
    const dto = {
      idempotencyKey: `order-cancel:${draft.id}`,
      expectedVersion: draft.version,
    };
    // No e-invoice preflight: a down payment invoice is never structured (ADR-0054 §4).
    await this.finalizeInTransaction(
      tx,
      draft,
      dto,
      hashCreditNoteFinalizeRequest(dto),
      null,
    );
    return draft.id;
  }

  /**
   * What a draft with these lines would be worth, without writing anything. Same invoice and
   * line rules as `createFromInvoice`; role and site checks are the caller's (AUT-2952).
   */
  async previewDraft(
    tenantId: string,
    invoiceId: string,
    dto: Pick<CreateCreditNoteDto, 'mode' | 'lines'>,
  ) {
    const invoice = await this.loadOriginalInvoice(tenantId, invoiceId);
    const originalSnapshot = this.assertCreditableOriginal(invoice);
    const { totals } = await this.prepareDraft(
      tenantId,
      invoice,
      originalSnapshot,
      dto,
    );
    return { invoice, totals };
  }

  private assertCreditableOriginal(invoice: Invoice): IssuedInvoiceSnapshot {
    this.assertInvoiceIssued(invoice);
    const originalSnapshot = this.requireIssuedSnapshot(invoice);
    this.assertEligibleOriginal(invoice);
    return originalSnapshot;
  }

  private async prepareDraft(
    tenantId: string,
    invoice: Invoice & { items: { id: string }[] },
    originalSnapshot: IssuedInvoiceSnapshot,
    dto: Pick<CreateCreditNoteDto, 'mode' | 'lines'>,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const priorCredits = await this.loadPriorCredits(tenantId, invoice.id, db);
    const originalLines = extractOriginalLineSnapshots(originalSnapshot);
    const remaining = computeRemainingLineBalances(originalLines, priorCredits);
    const draftLines = this.resolveDraftLines({
      dto,
      originalSnapshot,
      remaining,
      priorCredits,
      originalLines,
      invoiceItemIds: new Set(invoice.items.map((item) => item.id)),
    });

    const priorCreditTaxBuckets = await this.loadPriorCreditTaxBuckets(
      tenantId,
      invoice.id,
      db,
    );
    const isFullCredit = this.isFullCreditDraft(draftLines, remaining);
    const { totals, itemPayloads } = this.buildDraftItemPayloads({
      draftLines,
      originalSnapshot,
      priorCredits,
      originalLines,
      isFullCredit,
      priorCreditTaxBuckets,
    });

    await resolveMarginCredit(db, {
      tenantId,
      invoice,
      originalSnapshot,
      gross: totals.gross,
      isFullCredit,
    });
    return { priorCredits, totals, itemPayloads };
  }

  /** Read-only proposal: one total discount spread over the open lines, with the gross the draft will have. */
  async distributeDiscount(
    invoiceId: string,
    dto: DistributeCreditDiscountDto,
  ) {
    const { tenantId, invoice, originalSnapshot } =
      await this.loadCreditableInvoice(invoiceId);
    if (isMarginSchemeSnapshot(originalSnapshot)) {
      throw new UnprocessableEntityException({
        code: 'UNSUPPORTED_TAX_PROFILE',
        message: 'Margin-scheme invoices do not support a total discount.',
      });
    }
    const priorCredits = await this.loadPriorCredits(tenantId, invoice.id);
    const originalLines = extractOriginalLineSnapshots(originalSnapshot);
    const quantityLines = this.resolveExplicitLines({
      lines: (dto.quantityLines ?? []).map(({ originalItemId, quantity }) => ({
        originalItemId,
        quantity,
      })),
      originalSnapshot,
      remaining: computeRemainingLineBalances(originalLines, priorCredits),
      priorCredits,
      originalLines,
      invoiceItemIds: new Set(invoice.items.map((item) => item.id)),
    });
    return proposeCreditDiscount({
      unit: dto.unit,
      value: parseCreditNetAmount(dto.value),
      originalSnapshot,
      originalLines,
      priorCredits,
      quantityLines,
      priorCreditTaxBuckets: await this.loadPriorCreditTaxBuckets(
        tenantId,
        invoice.id,
      ),
    });
  }

  async listForInvoice(invoiceId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const invoice = await this.loadOriginalInvoice(tenantId, invoiceId);
    await assertCreditNoteReadAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
      invoice.site_id!,
    );

    const originalSnapshot = this.tryIssuedSnapshot(invoice);
    const priorCredits = await this.loadPriorCredits(tenantId, invoice.id);
    const remainingLines = this.buildRemainingLineDtos(
      originalSnapshot,
      priorCredits,
    );
    const coverageStatus = this.resolveCoverageStatus(
      remainingLines,
      priorCredits,
    );

    const [creditNotes, timeZone] = await Promise.all([
      this.prisma.creditNote.findMany({
        where: {
          tenant_id: tenantId,
          original_invoice_id: invoiceId,
          status: { not: CreditNoteStatus.VOID },
        },
        include: { items: true },
        orderBy: { createdAt: 'desc' },
      }),
      resolveSiteTimeZone(this.prisma, tenantId, invoice.site_id),
    ]);

    return {
      creditNotes: creditNotes.map((creditNote) =>
        this.serializeCreditNote(
          creditNote,
          originalSnapshot,
          priorCredits,
          timeZone,
        ),
      ),
      remainingLines,
      coverageStatus,
    };
  }

  async list(query: CreditNoteListQueryDto = {}) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    await assertCreditNoteReadAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
      siteId,
    );
    const page = parsePositiveListInt(query.page, 'page') ?? 1;
    const limit = resolveListLimit(query.limit);
    const where = buildCreditNoteListWhere(tenantId, siteId, query);

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.creditNote.findMany({
        where,
        include: { items: true },
        orderBy: withIdTieBreak({ createdAt: 'desc' }),
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.creditNote.count({ where }),
    ]);

    const data = await this.serializeListRows(tenantId, siteId, rows);

    return {
      data,
      meta: {
        total,
        page,
        pageSize: limit,
        pageCount: Math.ceil(total / limit),
      },
    };
  }

  /** Serializes list rows (offset and cursor mode) with the original invoice snapshot and prior credits. */
  async serializeListRows(
    tenantId: string,
    siteId: string,
    rows: (CreditNote & { items: CreditNoteItem[] })[],
  ) {
    const invoiceIds = [...new Set(rows.map((row) => row.original_invoice_id))];
    const [invoices, priorCreditsByInvoice, timeZone] = await Promise.all([
      this.prisma.invoice.findMany({
        where: { id: { in: invoiceIds }, tenant_id: tenantId },
        include: {
          customer: {
            select: { first_name: true, last_name: true, company_name: true },
          },
        },
      }),
      this.loadPriorCreditsByInvoice(tenantId, invoiceIds),
      resolveSiteTimeZone(this.prisma, tenantId, siteId),
    ]);
    const invoiceById = new Map(
      invoices.map((invoice) => [invoice.id, invoice]),
    );
    return rows.map((row) => {
      const invoice = invoiceById.get(row.original_invoice_id);
      return {
        ...this.serializeCreditNote(
          row,
          invoice ? this.tryIssuedSnapshot(invoice) : null,
          priorCreditsByInvoice.get(row.original_invoice_id) ?? [],
          timeZone,
        ),
        customerName: invoice ? customerLabel(invoice.customer) : null,
        originalInvoiceNumber: invoice?.invoice_number ?? null,
      };
    });
  }

  private async loadReadableCreditNote(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const creditNote = await this.loadCreditNote(tenantId, id);
    await assertCreditNoteReadAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
      creditNote.site_id,
    );
    return { tenantId, creditNote };
  }

  async findOne(id: string) {
    const { tenantId, creditNote } = await this.loadReadableCreditNote(id);

    const [invoice, priorCredits, timeZone] = await Promise.all([
      this.loadOriginalInvoice(tenantId, creditNote.original_invoice_id),
      this.loadPriorCredits(tenantId, creditNote.original_invoice_id),
      resolveSiteTimeZone(this.prisma, tenantId, creditNote.site_id),
    ]);
    const snapshot = this.tryIssuedSnapshot(invoice);

    return {
      ...this.serializeCreditNote(creditNote, snapshot, priorCredits, timeZone),
      // AUT-4300: only a structured document has an e-invoice to show.
      hasEInvoice: Boolean(creditNote.eInvoiceDocument),
      ...(creditNote.billing_error
        ? {
            releasedDeliveries: await loadReleasedDeliveries(
              this.prisma,
              tenantId,
              id,
            ),
          }
        : {}),
    };
  }

  /** Stock return state per credited item; visible to every role that may read the note. */
  async getStockReturns(id: string) {
    const { tenantId, creditNote } = await this.loadReadableCreditNote(id);
    return {
      creditNumber: creditNote.credit_number,
      lines: await loadStockReturnLines(this.prisma, tenantId, creditNote),
    };
  }

  private async loadWritableDraftCreditNote(
    id: string,
    notDraftMessage: string,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const creditNote = await this.loadCreditNote(tenantId, id);
    await this.assertCreditWriteAccess(tenantId, creditNote.site_id);

    if (creditNote.status !== CreditNoteStatus.DRAFT) {
      throw new ConflictException(notDraftMessage);
    }

    return { tenantId, creditNote };
  }

  async updateDraft(id: string, dto: UpdateCreditNoteDto) {
    const nextReason =
      dto.reason === undefined
        ? undefined
        : requireCreditNoteReason(dto.reason);
    const { tenantId, creditNote } = await this.loadWritableDraftCreditNote(
      id,
      'Only draft credit notes can be updated.',
    );
    if (creditNote.version !== dto.expectedVersion) {
      throw creditNoteStale();
    }

    const invoice = await this.loadOriginalInvoice(
      tenantId,
      creditNote.original_invoice_id,
    );
    const originalSnapshot = this.requireIssuedSnapshot(invoice);
    const priorCredits = await this.loadPriorCredits(tenantId, invoice.id);
    const originalLines = extractOriginalLineSnapshots(originalSnapshot);
    const remaining = computeRemainingLineBalances(originalLines, priorCredits);

    const timeZone = await resolveSiteTimeZone(
      this.prisma,
      tenantId,
      creditNote.site_id,
    );
    const nextDate = dto.date
      ? this.parseCreditDate(dto.date, timeZone)
      : creditNote.date;

    // Date/reason-only edits keep the stored lines: re-checking them against the
    // remaining balance would block a pure date correction after a partial credit.
    const payload = dto.lines
      ? await this.buildExplicitLinePayload({
          lines: dto.lines,
          originalSnapshot,
          remaining,
          priorCredits,
          originalLines,
          invoice,
          creditNoteId: id,
          billingError: creditNote.billing_error,
          tenantId,
        })
      : null;

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.assertCreditDatesAllowed(
        tx,
        tenantId,
        nextDate,
        originalSnapshot.date,
        timeZone,
        creditNote.legal_entity_id,
      );

      const result = await tx.creditNote.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          status: CreditNoteStatus.DRAFT,
          version: dto.expectedVersion,
        },
        data: {
          date: nextDate,
          reason: nextReason ?? creditNote.reason,
          ...(payload
            ? {
                total_net: payload.totals.net,
                total_tax: payload.totals.tax,
                total_gross: payload.totals.gross,
              }
            : {}),
          version: { increment: 1 },
        },
      });
      if (result.count === 0) {
        throw creditNoteStale();
      }

      if (payload) {
        await tx.creditNoteItem.deleteMany({
          where: { credit_note_id: id, tenant_id: tenantId },
        });
        await tx.creditNoteItem.createMany({
          data: payload.itemPayloads.map((item) => ({
            tenant_id: tenantId,
            credit_note_id: id,
            original_invoice_item_id: item.originalItemId,
            quantity: item.quantity,
            snapshot: item.snapshot as Prisma.InputJsonValue,
          })),
        });
      }

      const after = await tx.creditNote.findFirstOrThrow({
        where: { id, tenant_id: tenantId },
        include: { items: true },
      });
      await recordCreditNoteAudit(tx, {
        before: creditNote,
        after,
        timeZone,
      });
      return after;
    });

    return this.serializeCreditNote(
      updated,
      originalSnapshot,
      priorCredits,
      timeZone,
    );
  }

  async finalize(id: string, dto: FinalizeCreditNoteDto) {
    assertCreditNoteWriteRole(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    return runWithTransactionRetry(
      () => this.finalizeAttempt(tenantId, id, dto),
      CREDIT_NOTE_RETRY,
    );
  }

  /**
   * AUT-4541: the key is looked up before the status, because a lost connection can hide a commit, and again after an error: a
   * refusal must prove that nothing was issued under the key.
   */
  private async finalizeAttempt(
    tenantId: string,
    id: string,
    dto: FinalizeCreditNoteDto,
  ) {
    const requestHash = hashCreditNoteFinalizeRequest(dto);
    // Before the key lookup: a replay must not answer for a site the user has no access to.
    const { site_id: siteId } = await this.loadCreditNote(tenantId, id);
    await this.assertCreditWriteAccess(tenantId, siteId);
    const findStored = () =>
      this.findFinalizedByKey(tenantId, id, dto.idempotencyKey, requestHash);
    let stored = await findStored();
    if (!stored) {
      try {
        stored = await this.finalizeOnce(tenantId, id, dto, requestHash);
      } catch (error) {
        stored = await findStored();
        if (!stored) throw error;
      }
    }
    // Also on a replay: after a hidden commit nobody else asked for the PDF.
    if (!stored.pdf_storage_key) {
      await this.creditNotePdfService.requestGenerationAfterFinalize(stored.id);
    }
    return this.finalizedResponse(tenantId, stored.id);
  }

  private async findFinalizedByKey(
    tenantId: string,
    id: string,
    idempotencyKey: string,
    requestHash: string,
  ): Promise<CreditNote | null> {
    const existing = await this.prisma.creditNote.findFirst({
      where: { tenant_id: tenantId, idempotency_key: idempotencyKey },
    });
    if (!existing) return null;
    if (existing.id !== id) {
      await this.assertCreditWriteAccess(tenantId, existing.site_id);
      throw new ConflictException(
        'This idempotency key was already used with a different credit note.',
      );
    }
    if (existing.status !== CreditNoteStatus.FINALIZED) return null;
    if (existing.request_hash !== requestHash) {
      throw new ConflictException(
        'This idempotency key was already used with a different request body.',
      );
    }
    return existing;
  }

  private async finalizeOnce(
    tenantId: string,
    id: string,
    dto: FinalizeCreditNoteDto,
    requestHash: string,
  ): Promise<CreditNote> {
    const creditNote = await this.loadCreditNote(tenantId, id);
    await this.assertCreditWriteAccess(tenantId, creditNote.site_id);

    if (creditNote.status !== CreditNoteStatus.DRAFT) {
      throw new ConflictException('Only draft credit notes can be finalized.');
    }
    requireCreditNoteReason(creditNote.reason);
    if (creditNote.version !== dto.expectedVersion) {
      throw creditNoteStale();
    }

    return this.eInvoiceIssuance.run(
      this.finalizeCandidate(tenantId, creditNote),
      (preflight) =>
        this.commitFinalize(creditNote, dto, requestHash, preflight),
    );
  }

  private async finalizedResponse(tenantId: string, id: string) {
    const creditNote = await this.loadCreditNote(tenantId, id);
    const [invoice, priorCredits, timeZone] = await Promise.all([
      this.loadOriginalInvoice(tenantId, creditNote.original_invoice_id),
      this.loadPriorCredits(tenantId, creditNote.original_invoice_id),
      resolveSiteTimeZone(this.prisma, tenantId, creditNote.site_id),
    ]);
    return this.serializeCreditNote(
      creditNote,
      this.tryIssuedSnapshot(invoice),
      priorCredits,
      timeZone,
    );
  }

  /** Allocates the credited amounts from the original and the prior credit notes. */
  private async computeFinalizeFigures(
    tx: Prisma.TransactionClient,
    creditNote: CreditNoteWithItems,
    originalSnapshot: IssuedInvoiceSnapshot,
  ) {
    const { id, tenant_id: tenantId } = creditNote;
    const invoiceId = creditNote.original_invoice_id;
    const priorCredits = await this.loadPriorCredits(
      tenantId,
      invoiceId,
      tx,
      id,
    );
    const originalLines = extractOriginalLineSnapshots(originalSnapshot);
    const remaining = computeRemainingLineBalances(originalLines, priorCredits);
    const draftLines = creditNote.items.map(toDraftLine);
    // Under the lock: a goods credit can be issued or reversed while the draft waits.
    assertWholeRestCredited(creditNote.billing_error, draftLines, remaining);
    this.validateDraftLinesWithinRemaining({
      draftLines,
      originalSnapshot,
      priorCredits,
      originalLines,
    });

    const priorCreditTaxBuckets = await this.loadPriorCreditTaxBuckets(
      tenantId,
      invoiceId,
      tx,
      id,
    );
    const isFullCredit = this.isFullCreditDraft(draftLines, remaining);
    const { totals, itemPayloads } = this.buildDraftItemPayloads({
      draftLines,
      originalSnapshot,
      priorCredits,
      originalLines,
      isFullCredit,
      priorCreditTaxBuckets,
    });
    return {
      draftLines,
      priorCreditTaxBuckets,
      isFullCredit,
      totals,
      itemPayloads,
    };
  }

  /** The e-invoice preflight of a draft (ADR-0054 §4): reads without locks, writes nothing. */
  private finalizeCandidate(
    tenantId: string,
    creditNote: CreditNoteWithItems,
  ): (tx: Prisma.TransactionClient) => Promise<EInvoicePreparedCandidate> {
    return async (tx) => {
      const legalEntityId = creditNote.legal_entity_id;
      if (!(await isEInvoiceActive(tx, tenantId, legalEntityId))) return null;
      const invoice = await tx.invoice.findFirstOrThrow({
        where: { id: creditNote.original_invoice_id, tenant_id: tenantId },
        include: {
          customer: true,
          items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] },
        },
      });
      // The commit gate refuses a margin scheme credit note.
      if (invoice.tax_mode === InvoiceTaxMode.MARGIN_SCHEME) return null;
      const originalSnapshot = this.requireIssuedSnapshot(invoice);
      const figures = await this.computeFinalizeFigures(
        tx,
        creditNote,
        originalSnapshot,
      );
      const timeZone = await resolveSiteTimeZone(
        tx,
        tenantId,
        creditNote.site_id,
      );
      const built = buildCreditNoteSnapshot({
        originalSnapshot,
        originalInvoiceId: invoice.id,
        originalInvoiceNumber: invoice.invoice_number ?? '',
        originalInvoiceDate: invoice.date,
        reason: creditNote.reason,
        creditDate: creditNote.date,
        isFullCredit: figures.isFullCredit,
        lineSnapshots: figures.itemPayloads.map((item) => item.snapshot),
        committedAt: new Date(),
        timeZone,
        priorCreditTaxBuckets: figures.priorCreditTaxBuckets,
      });
      const snapshot = withStructuredFacts(built, originalSnapshot);
      return creditNoteCandidate(tx, {
        tenantId,
        creditNote,
        invoice,
        snapshot,
        correction: creditNoteCorrection(
          originalSnapshot,
          snapshot,
          figures.draftLines,
        ),
        timeZone,
      });
    };
  }

  /** Number, frozen snapshot and e-invoice staging in one transaction. */
  private commitFinalize(
    creditNote: CreditNoteToIssue,
    dto: FinalizeCreditNoteDto,
    requestHash: string,
    preflight: EInvoicePreflight | null,
  ) {
    return this.prisma.$transaction(
      (tx) =>
        this.finalizeInTransaction(tx, creditNote, dto, requestHash, preflight),
      LONG_TRANSACTION,
    );
  }

  private async finalizeInTransaction(
    tx: Prisma.TransactionClient,
    creditNote: CreditNoteToIssue,
    dto: FinalizeCreditNoteDto,
    requestHash: string,
    preflight: EInvoicePreflight | null,
  ) {
    const { id, tenant_id: tenantId } = creditNote;
    await this.lockForCredit(
      tx,
      tenantId,
      {
        siteIds: [creditNote.site_id],
        invoiceIds: [creditNote.original_invoice_id],
      },
      collectiveFinalizeLock(tx, creditNote),
    );

    const invoice = await tx.invoice.findFirstOrThrow({
      where: { id: creditNote.original_invoice_id, tenant_id: tenantId },
      include: {
        customer: true,
        items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] },
      },
    });
    const originalSnapshot = this.requireIssuedSnapshot(invoice);
    // Under the lock on the invoice: a final invoice may have deducted it since the draft.
    if (originalSnapshot.down_payment) {
      await assertDownPaymentNotDeducted(tx, tenantId, invoice.id);
    }
    const siteTimeZone = await resolveSiteTimeZone(
      tx,
      tenantId,
      creditNote.site_id,
    );
    await this.assertCreditDatesAllowed(
      tx,
      tenantId,
      creditNote.date,
      originalSnapshot.date,
      siteTimeZone,
      creditNote.legal_entity_id,
    );

    const {
      draftLines,
      priorCreditTaxBuckets,
      isFullCredit,
      totals,
      itemPayloads,
    } = await this.computeFinalizeFigures(tx, creditNote, originalSnapshot);
    await assertCreditLeavesWriteOff(tx, {
      tenantId,
      invoice,
      creditGross: totals.gross,
    });

    const margin = await resolveMarginCredit(tx, {
      tenantId,
      invoice,
      originalSnapshot,
      gross: totals.gross,
      isFullCredit,
      excludeCreditNoteId: id,
    });

    const committedAt = new Date();
    const built = buildCreditNoteSnapshot({
      originalSnapshot,
      originalInvoiceId: invoice.id,
      originalInvoiceNumber: invoice.invoice_number ?? '',
      originalInvoiceDate: invoice.date,
      reason: creditNote.reason,
      creditDate: creditNote.date,
      isFullCredit,
      lineSnapshots: itemPayloads.map((item) => item.snapshot),
      committedAt,
      timeZone: siteTimeZone,
      priorCreditTaxBuckets,
      margin,
    });
    // A preflight exists only for an e-invoice, which freezes its letterhead and deliveries too.
    const snapshot = preflight
      ? withStructuredFacts(built, originalSnapshot)
      : built;

    // A correction follows the supply of the original invoice. Refuses before numbering.
    const eInvoice = await openEInvoiceCommit(tx, {
      gate: {
        tenantId,
        legalEntityId: creditNote.legal_entity_id,
        customer: invoice.customer,
        invoiceId: invoice.id,
        supplyDate: invoice.supply_date_to ?? invoice.date,
        taxMode: invoice.tax_mode,
      },
      sourceId: id,
      draftUpdatedAt: creditNote.updatedAt,
      invoice,
      correction: creditNoteCorrection(originalSnapshot, snapshot, draftLines),
      prepared: { snapshot, ownership: { siteId: creditNote.site_id } },
      preflight,
    });

    const creditNumber = await generateCreditNoteNumber(
      tx,
      tenantId,
      creditNote.date,
      {
        legalEntityId: creditNote.legal_entity_id,
        siteId: creditNote.site_id,
        timeZone: siteTimeZone,
      },
    );

    const sealed = eInvoice.seal(creditNumber);
    await guardedStatusUpdate(bindStatusUpdateMany(tx.creditNote), {
      id,
      tenantId,
      from: CreditNoteStatus.DRAFT,
      to: CreditNoteStatus.FINALIZED,
      // The preflight ran without locks: a draft edited since then must not be sealed.
      extraWhere: { version: dto.expectedVersion },
      extraData: {
        credit_number: creditNumber,
        total_net: totals.net,
        total_tax: totals.tax,
        total_gross: totals.gross,
        non_revenue_total: creditNonRevenueTotal(
          itemPayloads.map((item) => item.snapshot),
        ),
        snapshot: sealed as unknown as Prisma.InputJsonValue,
        idempotency_key: dto.idempotencyKey,
        request_hash: requestHash,
        finalized_at: committedAt,
      },
      conflictMessage:
        'Credit note was already transitioned by another request',
    });

    // Each line gets its own snapshot, so replace the rows in two statements instead of one update per line. Ids and createdAt stay.
    const draftItems = new Map(
      creditNote.items.map((item) => [item.original_invoice_item_id, item]),
    );
    const removed = await tx.creditNoteItem.deleteMany({
      where: {
        credit_note_id: id,
        tenant_id: tenantId,
        id: { in: creditNote.items.map((item) => item.id) },
      },
    });
    if (removed.count !== creditNote.items.length) {
      throw creditNoteStale();
    }
    await tx.creditNoteItem.createMany({
      data: itemPayloads.map((item) => {
        const draftItem = draftItems.get(item.originalItemId)!;
        return {
          id: draftItem.id,
          tenant_id: tenantId,
          credit_note_id: id,
          original_invoice_item_id: item.originalItemId,
          quantity: draftItem.quantity,
          snapshot: item.snapshot as Prisma.InputJsonValue,
          createdAt: draftItem.createdAt,
        };
      }),
    });

    await eInvoice.persist(tx, id);
    if (invoice.vehicle_sale_id) {
      await syncSaleNovaStatus(tx, {
        tenantId,
        invoiceId: invoice.id,
        actorId: () => findAuditActorId(tx, this.tenantContext, tenantId),
      });
    }

    const row = await tx.creditNote.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
      include: { items: true },
    });
    await recordCreditNoteAudit(tx, {
      before: creditNote,
      after: row,
      timeZone: siteTimeZone,
    });
    await this.reopenWorkshopOrderIfFullyCredited(
      tx,
      invoice,
      originalSnapshot,
      committedAt,
    );
    return row;
  }

  /** AUT-4049: counts every finalized credit note, so partial ones that add up to the invoice reopen it too. */
  private async reopenWorkshopOrderIfFullyCredited(
    tx: Prisma.TransactionClient,
    invoice: Invoice,
    originalSnapshot: IssuedInvoiceSnapshot,
    creditedAt: Date,
  ) {
    // AUT-3338: a credited down payment or final invoice stops counting, whatever order it has.
    const downPayments = carriesDownPayments(originalSnapshot);
    if (!invoice.workshop_order_id && !downPayments) return;
    const credits = await this.loadPriorCredits(
      invoice.tenant_id,
      invoice.id,
      tx,
    );
    const coverage = this.resolveCoverageStatus(
      this.buildRemainingLineDtos(originalSnapshot, credits),
      credits,
    );
    if (coverage !== 'FULLY_CREDITED') return;
    if (!invoice.workshop_order_id) {
      await tx.invoice.updateMany({
        where: { id: invoice.id, tenant_id: invoice.tenant_id },
        data: { fully_credited_at: creditedAt },
      });
      return;
    }
    await releaseFullyCreditedInvoice(tx, this.domainEventStore, {
      tenantId: invoice.tenant_id,
      invoiceId: invoice.id,
      orderId: invoice.workshop_order_id,
      siteId: invoice.site_id!,
      creditedAt,
    });
  }

  async void(id: string, dto: VoidCreditNoteDto) {
    const { tenantId, creditNote } = await this.loadWritableDraftCreditNote(
      id,
      'Only draft credit notes can be voided.',
    );
    if (creditNote.version !== dto.expectedVersion) {
      throw creditNoteStale();
    }

    const timeZone = await resolveSiteTimeZone(
      this.prisma,
      tenantId,
      creditNote.site_id,
    );
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.creditNote.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          status: CreditNoteStatus.DRAFT,
          version: dto.expectedVersion,
        },
        data: {
          status: CreditNoteStatus.VOID,
          version: { increment: 1 },
        },
      });
      if (result.count === 0) {
        throw creditNoteStale();
      }
      await recordCreditNoteAudit(tx, {
        before: creditNote,
        after: { ...creditNote, status: CreditNoteStatus.VOID },
        timeZone,
      });
    });

    const [invoice, priorCredits, updated] = await Promise.all([
      this.loadOriginalInvoice(tenantId, creditNote.original_invoice_id),
      this.loadPriorCredits(tenantId, creditNote.original_invoice_id),
      this.loadCreditNote(tenantId, id),
    ]);
    return this.serializeCreditNote(
      updated,
      this.tryIssuedSnapshot(invoice),
      priorCredits,
      timeZone,
    );
  }

  private async loadOriginalInvoice(
    tenantId: string,
    invoiceId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const invoice = await tx.invoice.findFirst({
      where: { id: invoiceId, tenant_id: tenantId },
      include: { items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] } },
    });
    if (!invoice) {
      throw new NotFoundException('Invoice not found');
    }
    return orderItemsBySnapshot(invoice);
  }

  private async loadCreditNote(tenantId: string, id: string) {
    const creditNote = await this.prisma.creditNote.findFirst({
      where: { id, tenant_id: tenantId },
      include: {
        items: true,
        eInvoiceDocument: { select: { id: true } },
        original_invoice: { select: { origin: true } },
      },
    });
    if (!creditNote) {
      throw new NotFoundException('Credit note not found');
    }
    return creditNote;
  }

  private async assertCreditWriteAccess(tenantId: string, siteId: string) {
    assertCreditNoteWriteRole(this.tenantContext);
    await assertSiteReadAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
      siteId,
    );
  }

  private async buildExplicitLinePayload(input: {
    lines: NonNullable<UpdateCreditNoteDto['lines']>;
    originalSnapshot: IssuedInvoiceSnapshot;
    remaining: Map<string, LineBalance>;
    priorCredits: PriorCreditLine[];
    originalLines: OriginalLineSnapshot[];
    invoice: Invoice & { items: { id: string }[] };
    creditNoteId: string;
    billingError: boolean;
    tenantId: string;
  }) {
    const { originalSnapshot, remaining, priorCredits, originalLines } = input;
    const draftLines = this.resolveExplicitLines({
      lines: input.lines,
      originalSnapshot,
      remaining,
      priorCredits,
      originalLines,
      invoiceItemIds: new Set(input.invoice.items.map((item) => item.id)),
    });
    assertWholeRestCredited(input.billingError, draftLines, remaining);
    const isFullCredit = this.isFullCreditDraft(draftLines, remaining);
    if (isMarginSchemeSnapshot(originalSnapshot)) {
      assertMarginDraftLines(draftLines, isFullCredit);
    }
    const priorCreditTaxBuckets = await this.loadPriorCreditTaxBuckets(
      input.tenantId,
      input.invoice.id,
      this.prisma,
      input.creditNoteId,
    );
    const payload = this.buildDraftItemPayloads({
      draftLines,
      originalSnapshot,
      priorCredits,
      originalLines,
      isFullCredit,
      priorCreditTaxBuckets,
    });
    await resolveMarginCredit(this.prisma, {
      tenantId: input.tenantId,
      invoice: input.invoice,
      originalSnapshot,
      gross: payload.totals.gross,
      isFullCredit,
      excludeCreditNoteId: input.creditNoteId,
    });
    return payload;
  }

  private assertInvoiceIssued(invoice: Invoice) {
    if (!ELIGIBLE_INVOICE_STATUSES.includes(invoice.status)) {
      throw new ConflictException({
        code: 'CREDIT_NOTE_REQUIRES_ISSUED_INVOICE',
        message: 'Credit notes are only possible for issued invoices.',
      });
    }
  }

  private requireIssuedSnapshot(invoice: Invoice): IssuedInvoiceSnapshot {
    const snapshot = this.tryIssuedSnapshot(invoice);
    if (!snapshot) {
      throw new UnprocessableEntityException({
        code: 'LEGACY_DOCUMENT_UNSUPPORTED',
        message: 'Credit notes require a frozen invoice snapshot.',
      });
    }
    return snapshot;
  }

  private tryIssuedSnapshot(invoice: Invoice): IssuedInvoiceSnapshot | null {
    if (!isIssuedInvoiceSnapshot(invoice.snapshot)) {
      return null;
    }
    return invoice.snapshot;
  }

  private assertEligibleOriginal(invoice: Invoice) {
    if (
      !invoice.site_id ||
      !invoice.legal_entity_id ||
      !invoice.invoice_number
    ) {
      throw new UnprocessableEntityException({
        code: 'LEGACY_DOCUMENT_UNSUPPORTED',
        message: 'Invoice ownership or numbering evidence is incomplete.',
      });
    }
  }

  private parseCreditDate(value: string, timeZone: string): Date {
    const parsed = parseCalendarDateInTimeZone(value, timeZone);
    if (!parsed) {
      throw new BadRequestException('Invalid credit date.');
    }
    return parsed;
  }

  private async assertCreditDatesAllowed(
    tx: Prisma.TransactionClient,
    tenantId: string,
    creditDate: Date,
    originalSnapshotDate: string,
    timeZone: string,
    legalEntityId: string | null,
  ): Promise<void> {
    const creditDay = calendarDateInTimeZone(creditDate, timeZone);
    this.assertCreditDateNotBeforeOriginal(creditDay, originalSnapshotDate);
    this.assertCreditDateNotInFuture(creditDate, timeZone);
    await lockFinanceSettingsAndAssertOpen(
      tx,
      tenantId,
      new Date(`${creditDay}T00:00:00.000Z`),
      legalEntityId,
    );
  }

  private assertCreditDateNotInFuture(creditDate: Date, timeZone: string) {
    const today = calendarDateInTimeZone(new Date(), timeZone);
    if (calendarDateInTimeZone(creditDate, timeZone) > today) {
      throw new UnprocessableEntityException({
        code: 'CREDIT_DATE_IN_FUTURE',
        message: 'Credit date cannot be in the future.',
      });
    }
  }

  private assertCreditDateNotBeforeOriginal(
    creditDay: string,
    originalSnapshotDate: string,
  ) {
    if (creditDay < originalSnapshotDate) {
      throw new BadRequestException({
        code: 'CREDIT_DATE_BEFORE_INVOICE',
        message:
          'Credit date cannot be earlier than the original invoice date.',
      });
    }
  }

  private resolveDraftLines(input: {
    dto: Pick<CreateCreditNoteDto, 'mode' | 'lines'>;
    originalSnapshot: IssuedInvoiceSnapshot;
    remaining: Map<string, LineBalance>;
    priorCredits: PriorCreditLine[];
    originalLines: OriginalLineSnapshot[];
    invoiceItemIds: Set<string>;
  }): DraftLineInput[] {
    if (input.dto.mode === 'FULL') {
      return input.originalLines
        .map((line) => ({
          originalItemId: line.id,
          quantity:
            input.remaining.get(line.id)?.quantity ?? new Prisma.Decimal(0),
        }))
        .filter((line) => this.lineHasRemainingCredit(input.remaining, line));
    }

    if (!input.dto.lines?.length) {
      throw new BadRequestException(
        'Partial credits require at least one line.',
      );
    }

    const draftLines = this.resolveExplicitLines({
      lines: input.dto.lines,
      originalSnapshot: input.originalSnapshot,
      remaining: input.remaining,
      priorCredits: input.priorCredits,
      originalLines: input.originalLines,
      invoiceItemIds: input.invoiceItemIds,
    });
    if (isMarginSchemeSnapshot(input.originalSnapshot)) {
      assertMarginDraftLines(
        draftLines,
        this.isFullCreditDraft(draftLines, input.remaining),
      );
    }
    return draftLines;
  }

  private resolveExplicitLines(input: {
    lines: Array<{
      originalItemId: string;
      quantity?: string;
      netAmount?: string;
    }>;
    originalSnapshot: IssuedInvoiceSnapshot;
    remaining: Map<string, LineBalance>;
    priorCredits: PriorCreditLine[];
    originalLines: OriginalLineSnapshot[];
    invoiceItemIds: Set<string>;
  }): DraftLineInput[] {
    const originalLineIds = new Set(input.originalLines.map((line) => line.id));
    const seen = new Set<string>();

    return input.lines.map((line) => {
      if (
        !originalLineIds.has(line.originalItemId) ||
        !input.invoiceItemIds.has(line.originalItemId)
      ) {
        throw new BadRequestException(
          'Credit line does not belong to the original invoice.',
        );
      }
      if (seen.has(line.originalItemId)) {
        throw new BadRequestException(
          'Duplicate credit lines are not allowed.',
        );
      }
      seen.add(line.originalItemId);

      const resolved = this.resolveLineKind(input.remaining, line);
      const snapshotItem = input.originalSnapshot.items.find(
        (item) => item.id === line.originalItemId,
      );
      if (
        resolved.netAmount !== undefined &&
        snapshotItem &&
        originalLineSigns(snapshotItem).money < 0
      ) {
        throw new UnprocessableEntityException({
          code: 'NEGATIVE_LINE_CREDIT_UNSUPPORTED',
          message:
            'A price reduction cannot be applied to a negative line. Credit its quantity instead.',
        });
      }
      return resolved;
    });
  }

  private resolveLineKind(
    remaining: Map<string, LineBalance>,
    line: { originalItemId: string; quantity?: string; netAmount?: string },
  ): DraftLineInput {
    if (line.quantity !== undefined && line.netAmount === undefined) {
      return this.resolveQuantityLine(
        remaining,
        line.originalItemId,
        parseCreditQuantity(line.quantity),
      );
    }
    if (line.netAmount !== undefined && line.quantity === undefined) {
      return this.resolveAmountLine(
        remaining,
        line.originalItemId,
        parseCreditNetAmount(line.netAmount),
      );
    }
    throw new BadRequestException({
      code: 'CREDIT_LINE_KIND_INVALID',
      message: 'Send either a quantity or a net amount for a credit line.',
    });
  }

  private resolveQuantityLine(
    remaining: Map<string, LineBalance>,
    originalItemId: string,
    quantity: Prisma.Decimal,
  ): DraftLineInput {
    if (quantity.lte(0)) {
      throw new BadRequestException({
        code: 'CREDIT_QUANTITY_NOT_POSITIVE',
        message: 'Credit quantity must be greater than zero.',
      });
    }

    const balance = remaining.get(originalItemId);
    if (!this.lineHasRemainingCredit(remaining, { originalItemId, quantity })) {
      throw new ConflictException({
        code: 'CREDIT_LIMIT_EXCEEDED',
        message: 'No remaining creditable amount is available for this line.',
      });
    }
    if (!balance || quantity.gt(balance.quantity)) {
      throw new ConflictException({
        code: 'CREDIT_LIMIT_EXCEEDED',
        message: 'Credit quantity exceeds the remaining balance.',
      });
    }

    return { originalItemId, quantity };
  }

  private resolveAmountLine(
    remaining: Map<string, LineBalance>,
    originalItemId: string,
    netAmount: Prisma.Decimal,
  ): DraftLineInput {
    if (netAmount.lte(0)) {
      throw new BadRequestException({
        code: 'CREDIT_AMOUNT_INVALID',
        message: 'Credit amount must be greater than zero.',
      });
    }
    const balance = remaining.get(originalItemId);
    if (!balance || balance.quantity.lte(0) || balance.net.lte(0)) {
      throw new ConflictException({
        code: 'CREDIT_LIMIT_EXCEEDED',
        message: 'No remaining creditable amount is available for this line.',
      });
    }
    if (netAmount.gt(balance.net)) {
      throw new ConflictException({
        code: 'CREDIT_LIMIT_EXCEEDED',
        message: 'Credit amount exceeds the remaining balance.',
      });
    }
    return { originalItemId, quantity: new Prisma.Decimal(0), netAmount };
  }

  private buildDraftItemPayloads(input: {
    draftLines: DraftLineInput[];
    originalSnapshot: IssuedInvoiceSnapshot;
    priorCredits: PriorCreditLine[];
    originalLines: OriginalLineSnapshot[];
    isFullCredit: boolean;
    priorCreditTaxBuckets: readonly InvoiceSnapshotV2TaxBucket[];
  }) {
    if (input.draftLines.length === 0) {
      throw new ConflictException({
        code: 'CREDIT_LIMIT_EXCEEDED',
        message: 'No remaining creditable quantity is available.',
      });
    }

    const originalById = new Map(
      input.originalLines.map((line) => [line.id, line]),
    );
    const snapshotById = new Map(
      input.originalSnapshot.items.map((item) => [item.id, item]),
    );

    const itemPayloads = input.draftLines.map((line) => {
      const original = originalById.get(line.originalItemId);
      const snapshotItem = snapshotById.get(line.originalItemId);
      if (!original || !snapshotItem) {
        throw new BadRequestException('Unknown original invoice line.');
      }

      let amounts: AllocatedLineAmounts;
      try {
        amounts = line.netAmount
          ? allocateCreditNetAmount({
              original,
              netAmount: line.netAmount,
              taxRate: new Prisma.Decimal(snapshotItem.tax_rate),
              priorCredits: input.priorCredits,
            })
          : allocateCreditLineAmounts({
              original,
              creditQuantity: line.quantity,
              priorCredits: input.priorCredits,
            });
      } catch (error) {
        if (error instanceof Error) {
          throw new ConflictException({
            code: 'CREDIT_LIMIT_EXCEEDED',
            message: error.message,
          });
        }
        throw error;
      }
      const lineSnapshot = buildCreditNoteLineSnapshot({
        originalItemId: line.originalItemId,
        originalSnapshotItem: snapshotItem,
        ...applyOriginalLineSigns(snapshotItem, amounts),
        isAmountCredit: line.netAmount !== undefined,
        language: resolveDocumentLanguage(input.originalSnapshot),
      });

      return {
        originalItemId: line.originalItemId,
        quantity: amounts.quantity,
        snapshot: lineSnapshot,
      };
    });

    const summary = computeCreditNoteTaxSummary({
      originalSnapshot: input.originalSnapshot,
      lineSnapshots: itemPayloads.map((item) => item.snapshot),
      isFullCredit: input.isFullCredit,
      priorCreditTaxBuckets: input.priorCreditTaxBuckets,
    });
    // AUT-3338: cancelling a fully prepaid invoice moves no money, but frees its down payments.
    if (!(input.isFullCredit && isFullyPrepaid(input.originalSnapshot))) {
      assertCreditRefundsMoney({
        net: summary.totalNet,
        gross: summary.totalGross,
      });
    }
    assertCreditWithinInvoiceTotals({
      originalSnapshot: input.originalSnapshot,
      taxBreakdown: summary.taxBreakdown,
      priorCreditTaxBuckets: input.priorCreditTaxBuckets,
      totals: { net: summary.totalNet, gross: summary.totalGross },
    });

    return {
      totals: {
        net: summary.totalNet,
        tax: summary.totalTax,
        gross: summary.totalGross,
      },
      itemPayloads,
    };
  }

  private validateDraftLinesWithinRemaining(input: {
    draftLines: DraftLineInput[];
    originalSnapshot: IssuedInvoiceSnapshot;
    priorCredits: PriorCreditLine[];
    originalLines: OriginalLineSnapshot[];
  }) {
    const remaining = computeRemainingLineBalances(
      input.originalLines,
      input.priorCredits,
    );
    for (const line of input.draftLines) {
      const balance = remaining.get(line.originalItemId);
      if (!balance || !this.lineHasRemainingCredit(remaining, line)) {
        throw new ConflictException({
          code: 'CREDIT_LIMIT_EXCEEDED',
          message: 'No remaining creditable amount is available for this line.',
        });
      }
      if (line.quantity.gt(balance.quantity)) {
        throw new ConflictException({
          code: 'CREDIT_LIMIT_EXCEEDED',
          message: 'Credit quantity exceeds the remaining balance.',
        });
      }
      if (line.netAmount?.gt(balance.net)) {
        throw new ConflictException({
          code: 'CREDIT_LIMIT_EXCEEDED',
          message: 'Credit amount exceeds the remaining balance.',
        });
      }
    }
    if (isMarginSchemeSnapshot(input.originalSnapshot)) {
      assertMarginDraftLines(
        input.draftLines,
        this.isFullCreditDraft(input.draftLines, remaining),
      );
    }
  }

  private hasNoRemainingMoney(balance: LineBalance): boolean {
    return balance.net.lte(0) && balance.tax.lte(0) && balance.gross.lte(0);
  }

  private lineHasRemainingCredit(
    remaining: Map<string, LineBalance>,
    line: DraftLineInput,
  ): boolean {
    const balance = remaining.get(line.originalItemId);
    return (
      (line.quantity.gt(0) || line.netAmount !== undefined) &&
      balance !== undefined &&
      balance.quantity.gt(0) &&
      !this.hasNoRemainingMoney(balance)
    );
  }

  private isFullCreditDraft(
    draftLines: DraftLineInput[],
    remaining: Map<string, LineBalance>,
  ): boolean {
    for (const [lineId, balance] of remaining.entries()) {
      if (balance.quantity.lte(0)) {
        continue;
      }
      const credited = draftLines.find(
        (line) => line.originalItemId === lineId,
      );
      if (!credited || !credited.quantity.eq(balance.quantity)) {
        return false;
      }
    }
    return true;
  }

  private async loadPriorCredits(
    tenantId: string,
    invoiceId: string,
    tx: Prisma.TransactionClient = this.prisma,
    excludeCreditNoteId?: string,
  ): Promise<PriorCreditLine[]> {
    const byInvoice = await this.loadPriorCreditsByInvoice(
      tenantId,
      [invoiceId],
      tx,
      excludeCreditNoteId,
    );
    return byInvoice.get(invoiceId) ?? [];
  }

  private async loadPriorCreditTaxBuckets(
    tenantId: string,
    invoiceId: string,
    tx: Prisma.TransactionClient = this.prisma,
    excludeCreditNoteId?: string,
  ): Promise<InvoiceSnapshotV2TaxBucket[]> {
    const credits = await tx.creditNote.findMany({
      where: {
        tenant_id: tenantId,
        original_invoice_id: invoiceId,
        status: CreditNoteStatus.FINALIZED,
        ...(excludeCreditNoteId ? { id: { not: excludeCreditNoteId } } : {}),
      },
      select: { snapshot: true },
    });
    const buckets: InvoiceSnapshotV2TaxBucket[] = [];
    for (const credit of credits) {
      const snap = credit.snapshot as {
        tax_breakdown?: InvoiceSnapshotV2TaxBucket[];
      } | null;
      if (Array.isArray(snap?.tax_breakdown)) {
        buckets.push(...snap.tax_breakdown);
      }
    }
    return buckets;
  }

  private async loadPriorCreditsByInvoice(
    tenantId: string,
    invoiceIds: string[],
    tx: Prisma.TransactionClient = this.prisma,
    excludeCreditNoteId?: string,
  ): Promise<Map<string, PriorCreditLine[]>> {
    const credits = await tx.creditNote.findMany({
      where: {
        tenant_id: tenantId,
        original_invoice_id: { in: invoiceIds },
        status: CreditNoteStatus.FINALIZED,
        ...(excludeCreditNoteId ? { id: { not: excludeCreditNoteId } } : {}),
      },
      include: { items: true },
    });

    const linesByInvoice = new Map<string, PriorCreditLine[]>();
    for (const credit of credits) {
      const lines = linesByInvoice.get(credit.original_invoice_id) ?? [];
      lines.push(...credit.items.map(toPriorCreditLine));
      linesByInvoice.set(credit.original_invoice_id, lines);
    }
    return linesByInvoice;
  }

  /**
   * ADR-0023 lock order: site, finance settings, invoices. Dunning, payments and invoice issue hold the finance
   * settings before an invoice row, so an invoice locked first could deadlock with them. Everything the credit
   * depends on is read after this. Public for the reversal (AUT-2954) and the order cancellation (AUT-4689).
   * `collective` adds the legal entity before the site, and orders and deliveries before the invoice (AUT-4541).
   */
  async lockForCredit(
    tx: Prisma.TransactionClient,
    tenantId: string,
    rows: { siteIds: string[]; invoiceIds: string[] },
    collective?: CollectiveCreditLock,
  ): Promise<void> {
    if (collective) {
      await lockLegalEntityAndAssertActive(
        tx,
        tenantId,
        collective.legalEntityId,
      );
    }
    // The weaker lock lets foreign key checks of inserts pass that already hold the finance settings.
    await lockSitesAndAssertActive(
      tx,
      tenantId,
      rows.siteIds,
      'FOR NO KEY UPDATE',
    );
    await lockFinanceSettings(tx, tenantId);
    await collective?.lockDeliveries();
    for (const invoiceId of [...rows.invoiceIds].sort()) {
      await this.lockOriginalInvoice(tx, tenantId, invoiceId);
    }
  }

  private async lockOriginalInvoice(
    tx: Prisma.TransactionClient,
    tenantId: string,
    invoiceId: string,
  ) {
    // eslint-disable-next-line no-restricted-syntax -- ADR-0023 credit commands serialize on the original invoice.
    await tx.$queryRaw`
      SELECT id
      FROM invoices
      WHERE tenant_id = ${tenantId}
        AND id = ${invoiceId}
      FOR UPDATE
    `;
  }

  private buildRemainingLineDtos(
    originalSnapshot: IssuedInvoiceSnapshot | null,
    priorCredits: PriorCreditLine[],
  ) {
    if (originalSnapshot === null) {
      return [];
    }

    const originalLines = extractOriginalLineSnapshots(originalSnapshot);
    const originalById = new Map(originalLines.map((line) => [line.id, line]));
    const moneySignById = new Map(
      originalSnapshot.items.map((item) => [
        item.id,
        originalLineSigns(item).money,
      ]),
    );
    const sign = (id: string) => moneySignById.get(id) ?? 1;
    return [
      ...computeRemainingLineBalances(originalLines, priorCredits).entries(),
    ].map(([originalItemId, balance]) => ({
      originalItemId,
      originalQuantity: originalById.get(originalItemId)!.quantity.toFixed(3),
      originalNet: originalById
        .get(originalItemId)!
        .net.mul(sign(originalItemId))
        .toFixed(2),
      originalTax: originalById
        .get(originalItemId)!
        .tax.mul(sign(originalItemId))
        .toFixed(2),
      remainingQuantity: balance.quantity.toFixed(3),
      remainingNet: balance.net.mul(sign(originalItemId)).toFixed(2),
      remainingTax: balance.tax.mul(sign(originalItemId)).toFixed(2),
      remainingGross: balance.gross.mul(sign(originalItemId)).toFixed(2),
    }));
  }

  private resolveCoverageStatus(
    remainingLines: Array<{ remainingQuantity: string; remainingNet: string }>,
    priorCredits: PriorCreditLine[],
  ): 'NONE' | 'PARTIALLY_CREDITED' | 'FULLY_CREDITED' {
    if (priorCredits.length === 0) {
      return 'NONE';
    }

    // Signed: a remainder of +50 and -50 (negative line) refunds nothing, so the invoice counts as fully credited.
    const remainingNetTotal = remainingLines.reduce(
      (sum, line) => sum.add(line.remainingNet),
      new Prisma.Decimal(0),
    );
    const hasRemaining =
      remainingNetTotal.gt(0) &&
      remainingLines.some(
        (line) =>
          Number.parseFloat(line.remainingQuantity) > 0 &&
          Number.parseFloat(line.remainingNet) > 0,
      );
    return hasRemaining ? 'PARTIALLY_CREDITED' : 'FULLY_CREDITED';
  }

  private serializeCreditNote(
    creditNote: CreditNoteWithItems,
    originalSnapshot: IssuedInvoiceSnapshot | null,
    priorCredits: PriorCreditLine[],
    timeZone = DEFAULT_INVOICE_TIME_ZONE,
  ) {
    const remainingLines = this.buildRemainingLineDtos(
      originalSnapshot,
      priorCredits,
    );

    return {
      id: creditNote.id,
      originalInvoiceId: creditNote.original_invoice_id,
      status: creditNote.status,
      creditNumber: creditNote.credit_number,
      date: calendarDateInTimeZone(creditNote.date, timeZone),
      reason: creditNote.reason,
      billingError: creditNote.billing_error,
      version: creditNote.version,
      totalNet: creditNote.total_net.toFixed(2),
      totalTax: creditNote.total_tax.toFixed(2),
      totalGross: creditNote.total_gross.toFixed(2),
      items: creditNote.items.map((item) => ({
        id: item.id,
        originalInvoiceItemId: item.original_invoice_item_id,
        quantity: item.quantity.toFixed(3),
        snapshot: (item.snapshot as Record<string, unknown> | null) ?? null,
      })),
      remainingLines,
      pdfGeneratedAt: creditNote.pdf_generated_at?.toISOString() ?? null,
      pdfGenerationError: creditNote.pdf_generation_error ?? null,
      reversalNumber: creditNote.reversal_number ?? null,
      reversalDate:
        creditNote.reversal_date?.toISOString().slice(0, 10) ?? null,
    };
  }
}
