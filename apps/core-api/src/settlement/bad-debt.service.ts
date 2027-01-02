import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  InvoiceStatus,
  InvoiceWriteOffReason,
  LegalEntityCountry,
  Prisma,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { keepBankUndoPossible } from '../bank-reconciliation/bank-invoice-revision.js';
import { reopenInvoiceWithOpenAmount } from '../credit-notes/credit-note-reversal.reopen.js';
import {
  assertNotInLockedFiscalPeriod,
  isInLockedFiscalPeriod,
  lockFinanceSettingsAndLoadFiscalLock,
} from '../finance/fiscal-lock.helpers.js';
import {
  BAD_DEBT_REASONS,
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from '../finance/receivables/invoice-balance.js';
import { viennaToday } from '../finance/receivables/receivables-bucket.js';
import { closedThrough } from '../finance/closed-through.js';
import { resolveReversalDay } from '../finance/reversal-day.js';
import { computeBadDebtTax } from '../finance/write-off/bad-debt-tax.js';
import { standingTaxLines } from '../finance/write-off/write-off-tax.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockSitesBeforeFinanceSettings } from '../site/document-retarget.helpers.js';
import { SiteContextService } from '../site/site-context.service.js';
import { requireActiveCurrentUser } from '../site/site.authorization.js';
import { documentStream } from '../vehicle-document/vehicle-document.http.js';
import {
  prepareDocumentFile,
  type VehicleDocumentUpload,
} from '../vehicle-document/vehicle-document-file.js';
import {
  badDebtAlreadyReversed,
  badDebtAmountInvalid,
  badDebtDateInvalid,
  badDebtFeeInvalid,
  badDebtHasRecovery,
  badDebtNewerRecoveryFirst,
  badDebtNotFound,
  badDebtNotPossible,
  badDebtPaymentPending,
} from './bad-debt.errors.js';
import { maxBadDebtFee } from './bad-debt-fees.js';
import { assertSameRequest, findBadDebtRequest } from './bad-debt-request.js';
import type {
  BadDebtPreviewDto,
  BadDebtPreviewQueryDto,
  RecordBadDebtDto,
  ReverseBadDebtDto,
} from './dto/bad-debt.dto.js';
import { InvoiceEvidenceStorage } from './invoice-evidence.storage.js';
import { hasUnfinishedPayment } from './settlement-provider.helpers.js';
import { SettlementService } from './settlement.service.js';
import { resolveTransferScope } from './transfer-payment.booking.js';

type Scope = { tenantId: string; siteId: string };
type Db = Prisma.TransactionClient;

const OPEN_STATUSES: InvoiceStatus[] = [
  InvoiceStatus.ISSUED,
  InvoiceStatus.FINALIZED,
];

const isoDay = (value: Date) => value.toISOString().slice(0, 10);

function invoiceSelect(tenantId: string) {
  const balance = invoiceBalanceSelect(tenantId);
  return {
    ...balance,
    credit_notes: {
      ...balance.credit_notes,
      select: { ...balance.credit_notes.select, snapshot: true },
    },
    write_offs: {
      ...balance.write_offs,
      select: {
        ...balance.write_offs.select,
        tax_lines: true,
        fee_amount: true,
        createdAt: true,
      },
    },
    id: true,
    status: true,
    date_day: true,
    site_id: true,
    legal_entity_id: true,
    snapshot: true,
    items: {
      where: { tenant_id: tenantId },
      select: { id: true, accounting_snapshot: true },
    },
    down_payment: { select: { id: true } },
    legal_entity: { select: { country_iso: true } },
  } satisfies Prisma.InvoiceSelect;
}

type Invoice = Prisma.InvoiceGetPayload<{
  select: ReturnType<typeof invoiceSelect>;
}>;

/** The open amount less payments on the way: what can be given up now. */
function writableAmount(invoice: Invoice): Prisma.Decimal {
  const { outstanding, pending } = computeInvoiceBalance(invoice);
  return Prisma.Decimal.max(0, outstanding.minus(pending));
}

/** An unpaid down payment invoice has no VAT booked yet (AUT-3338), so nothing could be corrected. */
function assertWritable(invoice: Invoice): string {
  if (
    !OPEN_STATUSES.includes(invoice.status) ||
    invoice.down_payment ||
    !invoice.legal_entity_id
  ) {
    throw badDebtNotPossible();
  }
  return invoice.legal_entity_id;
}

function taxOf(invoice: Invoice, amount: Prisma.Decimal) {
  const tax = computeBadDebtTax(amount, {
    ...invoice,
    standing: standingTaxLines(invoice.write_offs),
  });
  if (!tax) throw badDebtNotPossible();
  return tax;
}

/**
 * Later entries froze their VAT against this write-off: a payment always, and on a margin car every later
 * write-off too, which corrected only what this one left of the margin VAT.
 */
function assertTakenBackInOrder(
  invoice: {
    snapshot: unknown;
    write_offs: ReadonlyArray<{
      reason: InvoiceWriteOffReason;
      createdAt: Date;
    }>;
  },
  createdAt: Date,
): void {
  const later = invoice.write_offs.filter((w) => w.createdAt > createdAt);
  if (later.some((w) => w.reason === InvoiceWriteOffReason.RECOVERY)) {
    throw badDebtHasRecovery();
  }
  if (later.length && isMarginScheme(invoice.snapshot)) {
    throw badDebtNewerRecoveryFirst();
  }
}

const isMarginScheme = (snapshot: unknown) =>
  (snapshot as { tax_mode?: string } | null)?.tax_mode === 'MARGIN_SCHEME';

/**
 * AUT-4237: writes off an uncollectable receivable with its VAT correction, and takes it back with a counter
 * entry. The proof is stored with the entry and stays.
 */
@Injectable()
export class BadDebtService {
  private readonly logger = new Logger(BadDebtService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(SettlementService)
    private readonly settlement: SettlementService,
    @Inject(InvoiceEvidenceStorage)
    private readonly storage: InvoiceEvidenceStorage,
  ) {}

  async preview(
    invoiceId: string,
    query: BadDebtPreviewQueryDto,
  ): Promise<BadDebtPreviewDto> {
    const scope = await this.scope();
    const invoice = await this.load(this.prisma, scope, invoiceId);
    const legalEntityId = assertWritable(invoice);
    const max = writableAmount(invoice);
    const requested = query.amount ? new Prisma.Decimal(query.amount) : null;
    const split =
      requested && requested.gt(0) && requested.lte(max)
        ? taxOf(invoice, requested)
        : null;
    return {
      maxAmount: max.toFixed(2),
      country: invoice.legal_entity?.country_iso ?? LegalEntityCountry.AT,
      invoiceDate: isoDay(invoice.date_day),
      closedThrough: await closedThrough(
        this.prisma,
        scope.tenantId,
        legalEntityId,
      ),
      marginScheme: isMarginScheme(invoice.snapshot),
      feeMaximum: (
        await maxBadDebtFee(this.prisma, scope.tenantId, invoice)
      ).toFixed(2),
      ...(split
        ? { net: split.net.toFixed(2), tax: split.tax.toFixed(2) }
        : {}),
    };
  }

  async record(
    invoiceId: string,
    dto: RecordBadDebtDto,
    upload: VehicleDocumentUpload,
  ) {
    const scope = await this.scope();
    const pre = await this.load(this.prisma, scope, invoiceId);
    const file = await prepareDocumentFile(upload);
    const size = file.bytes.length;
    const recorded = await this.findRequest(scope, dto);
    if (recorded) return this.replay(recorded, invoiceId, dto, size);
    assertWritable(pre);
    this.assertDate(dto.uncollectibleOn, pre);
    const { id: userId } = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      scope.tenantId,
    );
    const location = await this.storage.store({
      tenantId: scope.tenantId,
      invoiceId,
      writeOffId: dto.requestId,
      extension: file.extension,
      bytes: file.bytes,
      contentType: file.mimeType,
    });
    try {
      await this.prisma.$transaction((tx) =>
        this.book(tx, scope, invoiceId, dto, userId, {
          evidence_file_name: file.fileName,
          evidence_mime_type: file.mimeType,
          evidence_size_bytes: file.bytes.length,
          evidence_bucket: location.bucket,
          evidence_key: location.key,
        }),
      );
    } catch (error) {
      // A parallel request with the same id may have recorded it; on this invoice it owns the file.
      const winner = await this.findRequest(scope, dto);
      if (winner?.invoice_id !== invoiceId) {
        await this.storage
          .remove(location)
          .catch(() => this.logger.warn(`Orphaned evidence ${location.key}`));
      }
      if (!winner) throw error;
      return this.replay(winner, invoiceId, dto, size);
    }
    return this.settlement.getSettlement(invoiceId);
  }

  async reverse(invoiceId: string, id: string, dto: ReverseBadDebtDto) {
    const scope = await this.scope();
    const { tenantId, siteId } = scope;
    const { id: userId } = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    await this.prisma.$transaction(async (tx) => {
      await lockSitesBeforeFinanceSettings(tx, tenantId, [siteId]);
      const invoice = await this.load(tx, scope, invoiceId);
      const lock = await lockFinanceSettingsAndLoadFiscalLock(
        tx,
        tenantId,
        invoice.legal_entity_id,
      );
      const row = await this.findEntry(tx, scope, invoiceId, id);
      if (row.reversed_on) throw badDebtAlreadyReversed();
      // Read again under the lock: a payment may just have come in on it.
      const fresh = await this.load(tx, scope, invoiceId);
      assertTakenBackInOrder(fresh, row.createdAt);
      const reversedOn = resolveReversalDay(dto.reversalDate, [
        isoDay(row.booked_on),
      ]);
      assertNotInLockedFiscalPeriod(reversedOn, lock);
      const updated = await tx.invoiceWriteOff.updateMany({
        where: { id, tenant_id: tenantId, reversed_on: null },
        data: { reversed_on: reversedOn },
      });
      if (updated.count !== 1) throw badDebtAlreadyReversed();
      // A rest paid off meanwhile had marked the invoice paid; with the write-off gone it is open again.
      await keepBankUndoPossible(
        tx,
        {
          tenantId,
          siteId,
          legalEntityId: invoice.legal_entity_id!,
          invoiceId,
        },
        () => reopenInvoiceWithOpenAmount(tx, tenantId, invoiceId),
      );
      await this.audit(tx, tenantId, userId, invoiceId, {
        event: 'invoice.bad_debt.reversed',
        writeOffId: id,
        amount: row.amount.toFixed(2),
        reversed_on: isoDay(reversedOn),
      });
    });
    return this.settlement.getSettlement(invoiceId);
  }

  async evidence(invoiceId: string, id: string) {
    const scope = await this.scope();
    await this.load(this.prisma, scope, invoiceId);
    const row = await this.findEntry(this.prisma, scope, invoiceId, id);
    if (!row.evidence_bucket || !row.evidence_key) throw badDebtNotFound();
    return documentStream({
      bytes: await this.storage.read({
        bucket: row.evidence_bucket,
        key: row.evidence_key,
      }),
      mimeType: row.evidence_mime_type!,
      fileName: row.evidence_file_name!,
    });
  }

  private async book(
    tx: Db,
    scope: Scope,
    invoiceId: string,
    dto: RecordBadDebtDto,
    userId: string,
    evidence: Pick<
      Prisma.InvoiceWriteOffUncheckedCreateInput,
      | 'evidence_file_name'
      | 'evidence_mime_type'
      | 'evidence_size_bytes'
      | 'evidence_bucket'
      | 'evidence_key'
    >,
  ): Promise<void> {
    const { tenantId, siteId } = scope;
    await lockSitesBeforeFinanceSettings(tx, tenantId, [siteId]);
    const { legal_entity_id } = await this.load(tx, scope, invoiceId);
    const lock = await lockFinanceSettingsAndLoadFiscalLock(
      tx,
      tenantId,
      legal_entity_id,
    );
    const invoice = await this.load(tx, scope, invoiceId);
    const legalEntityId = assertWritable(invoice);
    this.assertDate(dto.uncollectibleOn, invoice);
    if (await hasUnfinishedPayment(tx, tenantId, invoiceId)) {
      throw badDebtPaymentPending();
    }
    const amount = new Prisma.Decimal(dto.amount);
    if (!amount.gt(0) || amount.gt(writableAmount(invoice))) {
      throw badDebtAmountInvalid();
    }
    const fee = new Prisma.Decimal(dto.feeAmount ?? 0);
    if (fee.gt(await maxBadDebtFee(tx, tenantId, invoice))) {
      throw badDebtFeeInvalid();
    }
    const split = taxOf(invoice, amount);
    // A month closed for the caller takes no booking: the entry is posted today and keeps its tax month.
    const taxDay = new Date(dto.uncollectibleOn);
    const bookedOn = isInLockedFiscalPeriod(taxDay, lock)
      ? new Date(viennaToday())
      : taxDay;
    assertNotInLockedFiscalPeriod(bookedOn, lock);
    await tx.invoiceWriteOff.create({
      data: {
        id: dto.requestId,
        tenant_id: tenantId,
        invoice_id: invoiceId,
        site_id: siteId,
        legal_entity_id: legalEntityId,
        reason: dto.reason,
        amount,
        net: split.net,
        tax: split.tax,
        tax_lines: split.lines,
        booked_on: bookedOn,
        uncollectible_on: new Date(dto.uncollectibleOn),
        fee_amount: dto.feeAmount ?? null,
        created_by_user_id: userId,
        ...evidence,
      },
    });
    await this.audit(tx, tenantId, userId, invoiceId, {
      event: 'invoice.bad_debt.written_off',
      writeOffId: dto.requestId,
      reason: dto.reason,
      amount: amount.toFixed(2),
      net: split.net.toFixed(2),
      tax: split.tax.toFixed(2),
      uncollectible_on: dto.uncollectibleOn,
      booked_on: isoDay(bookedOn),
    });
  }

  private assertDate(date: string, invoice: Invoice): void {
    if (date > viennaToday() || date < isoDay(invoice.date_day)) {
      throw badDebtDateInvalid();
    }
  }

  private scope(): Promise<Scope> {
    return resolveTransferScope(
      this.prisma,
      this.tenantContext,
      this.siteContext,
    );
  }

  private async load(
    db: Db | PrismaService,
    { tenantId, siteId }: Scope,
    invoiceId: string,
  ): Promise<Invoice> {
    const invoice = await db.invoice.findFirst({
      where: { id: invoiceId, tenant_id: tenantId, site_id: siteId },
      select: invoiceSelect(tenantId),
    });
    if (!invoice) throw badDebtNotFound();
    return invoice;
  }

  private findRequest(scope: Scope, dto: RecordBadDebtDto) {
    return findBadDebtRequest(this.prisma, scope.tenantId, dto.requestId);
  }

  private replay(
    recorded: NonNullable<Awaited<ReturnType<typeof findBadDebtRequest>>>,
    invoiceId: string,
    dto: RecordBadDebtDto,
    evidenceSize: number,
  ) {
    assertSameRequest(recorded, invoiceId, dto, evidenceSize);
    return this.settlement.getSettlement(invoiceId);
  }

  private async findEntry(
    db: Db | PrismaService,
    { tenantId, siteId }: Scope,
    invoiceId: string,
    id: string,
  ) {
    const row = await db.invoiceWriteOff.findFirst({
      where: {
        id,
        tenant_id: tenantId,
        site_id: siteId,
        invoice_id: invoiceId,
        reason: { in: [...BAD_DEBT_REASONS] },
      },
    });
    if (!row) throw badDebtNotFound();
    return row;
  }

  private async audit(
    tx: Db,
    tenantId: string,
    userId: string,
    invoiceId: string,
    after: Record<string, string>,
  ): Promise<void> {
    await tx.auditLog.create({
      data: {
        tenant_id: tenantId,
        entity_type: 'Invoice',
        entity_id: invoiceId,
        action: AuditLogAction.UPDATE,
        actor_user_id: userId,
        actor_role: this.tenantContext.getAuthenticatedUser()?.role ?? null,
        actor_type: AuditActorType.USER,
        after,
      },
    });
  }
}
