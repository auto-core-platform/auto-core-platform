import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CreditNoteStatus, Prisma } from '@prisma/client';
import { isCreditNoteSnapshotV2 } from '../finance/accounting-export/accounting-export-booking-rows.js';
import {
  LONG_TRANSACTION,
  runWithTransactionRetry,
} from '../common/prisma/run-with-transaction-retry.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import { creditNoteStale } from '../common/errors/invoice-state-errors.js';
import { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { lockFinanceSettingsAndAssertOpen } from '../finance/fiscal-lock.helpers.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  calendarDateInTimeZone,
  resolveSiteTimeZone,
} from '../sales/helpers/invoice-number.helpers.js';
import { assertSiteReadAccess } from '../site/site.authorization.js';
import { restoreReversedCreditInvoice } from '../workshop/workshop-order-rebilling.helpers.js';
import {
  carriesDownPayments,
  restoreCreditedDownPaymentInvoice,
} from '../invoices/down-payment-settlement.js';
import {
  assertCreditNoteReadAccess,
  assertCreditNoteWriteRole,
} from './credit-note-read-access.js';
import { recordCreditNoteAudit } from './credit-note-audit.js';
import { collectiveReversalLock } from './credit-note-deliveries.js';
import { CREDIT_NOTE_RETRY } from './credit-note-transaction.js';
import { syncSaleNovaStatus } from '../vehicle-stock/lines/vehicle-sale-nova.credit.js';
import { findAuditActorId } from '../vehicle-stock/vehicle-sale.audit.js';
import { reopenInvoiceWithOpenAmount } from './credit-note-reversal.reopen.js';
import { generateCreditNoteReversalNumber } from './credit-note-reversal.number.js';
import {
  CREDIT_NOTE_REVERSAL_BLOCK_MESSAGES,
  findCreditNoteReversalBlock,
  sumPaidOutCredit,
} from './credit-note-reversal.rules.js';
import { buildCreditNoteReversalSnapshot } from './credit-note-reversal.snapshot.js';
import { CreditNotesService } from './credit-notes.service.js';
import type {
  CreditNoteReversalStateDto,
  ReverseCreditNoteDto,
} from './dto/credit-note-reversal.dto.js';

/** AUT-3338: a restored down payment or final invoice counts again. */
async function restoreDownPayments(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoice: {
    id: string;
    fully_credited_at: Date | null;
    snapshot: unknown;
  },
): Promise<void> {
  const snapshot = (invoice.snapshot ?? {}) as Parameters<
    typeof carriesDownPayments
  >[0];
  if (!invoice.fully_credited_at || !carriesDownPayments(snapshot)) return;
  await restoreCreditedDownPaymentInvoice(tx, tenantId, invoice.id, snapshot);
}

@Injectable()
export class CreditNoteReversalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly domainEventStore: DomainEventStoreService,
    private readonly creditNotesService: CreditNotesService,
  ) {}

  /** What the page needs to offer the reversal: why not, how much was paid out, which month. */
  async getState(id: string): Promise<CreditNoteReversalStateDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const creditNote = await this.load(this.prisma, tenantId, id);
    await assertCreditNoteReadAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
      creditNote.site_id,
    );
    const invoice = creditNote.original_invoice;
    const [blockedCode, paidOut, today] = await Promise.all([
      findCreditNoteReversalBlock(this.prisma, creditNote, invoice),
      sumPaidOutCredit(
        this.prisma,
        tenantId,
        invoice.id,
        creditNote.total_gross,
      ),
      this.today(this.prisma, tenantId, creditNote.site_id),
    ]);
    return {
      blockedCode,
      paidOutAmount: paidOut.toFixed(2),
      earlierMonth:
        creditNote.date.toISOString().slice(0, 7) < today.slice(0, 7),
    };
  }

  /** Creates the "Storno der Gutschrift": whole credit note, once, dated today. */
  async reverse(id: string, dto: ReverseCreditNoteDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const found = await this.load(this.prisma, tenantId, id);
    assertCreditNoteWriteRole(this.tenantContext);
    await assertSiteReadAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
      found.site_id,
    );

    // No key: after a lost answer the status check says that the note is already reversed.
    await runWithTransactionRetry(
      () =>
        this.prisma.$transaction(async (tx) => {
          await this.creditNotesService.lockForCredit(
            tx,
            tenantId,
            {
              siteIds: [found.site_id],
              invoiceIds: [found.original_invoice_id],
            },
            collectiveReversalLock(tx, found),
          );
          await this.applyReversal(tx, tenantId, id, dto);
        }, LONG_TRANSACTION),
      CREDIT_NOTE_RETRY,
    );

    return this.creditNotesService.findOne(id);
  }

  private async applyReversal(
    tx: Prisma.TransactionClient,
    tenantId: string,
    id: string,
    dto: ReverseCreditNoteDto,
  ) {
    const creditNote = await this.load(tx, tenantId, id);
    const invoice = creditNote.original_invoice;
    const blockedCode = await findCreditNoteReversalBlock(
      tx,
      creditNote,
      invoice,
    );
    if (blockedCode) {
      throw new ConflictException({
        code: blockedCode,
        message: CREDIT_NOTE_REVERSAL_BLOCK_MESSAGES[blockedCode],
      });
    }
    if (creditNote.version !== dto.expectedVersion) {
      throw creditNoteStale();
    }
    const creditSnapshot = creditNote.snapshot;
    if (!isCreditNoteSnapshotV2(creditSnapshot) || !creditNote.credit_number) {
      throw new UnprocessableEntityException({
        code: 'LEGACY_DOCUMENT_UNSUPPORTED',
        message: 'Reversing requires a version-2 credit note.',
      });
    }
    await this.assertPayoutConfirmed(tx, tenantId, creditNote, dto);

    const timeZone = await resolveSiteTimeZone(
      tx,
      tenantId,
      creditNote.site_id,
    );
    const reversalDate = calendarDateInTimeZone(new Date(), timeZone);
    const bookingDate = new Date(`${reversalDate}T00:00:00.000Z`);
    await lockFinanceSettingsAndAssertOpen(
      tx,
      tenantId,
      bookingDate,
      creditNote.legal_entity_id,
    );
    const committedAt = new Date();
    const reversalNumber = await generateCreditNoteReversalNumber(
      tx,
      tenantId,
      creditNote.legal_entity_id,
      Number(reversalDate.slice(0, 4)),
    );
    await guardedStatusUpdate(bindStatusUpdateMany(tx.creditNote), {
      id,
      tenantId,
      from: CreditNoteStatus.FINALIZED,
      to: CreditNoteStatus.REVERSED,
      extraWhere: { version: dto.expectedVersion },
      extraData: {
        reversal_number: reversalNumber,
        reversal_date: bookingDate,
        reversal_snapshot: buildCreditNoteReversalSnapshot({
          creditSnapshot,
          creditNumber: creditNote.credit_number,
          reversalDate,
          committedAt,
        }) as unknown as Prisma.InputJsonValue,
        reversed_at: committedAt,
        version: { increment: 1 },
      },
      conflictMessage:
        'Credit note was already transitioned by another request',
    });
    await recordCreditNoteAudit(tx, {
      before: creditNote,
      after: await this.load(tx, tenantId, id),
      timeZone,
    });
    await reopenInvoiceWithOpenAmount(tx, tenantId, invoice.id);
    await restoreDownPayments(tx, tenantId, invoice);
    if (invoice.vehicle_sale_id) {
      await syncSaleNovaStatus(tx, {
        tenantId,
        invoiceId: invoice.id,
        actorId: () => findAuditActorId(tx, this.tenantContext, tenantId),
      });
    }
    if (invoice.workshop_order_id && invoice.fully_credited_at) {
      await restoreReversedCreditInvoice(tx, this.domainEventStore, {
        tenantId,
        invoiceId: invoice.id,
        orderId: invoice.workshop_order_id,
        siteId: invoice.site_id!,
      });
    }
  }

  /** Money already paid out needs an explicit yes to exactly that amount. */
  private async assertPayoutConfirmed(
    tx: Prisma.TransactionClient,
    tenantId: string,
    creditNote: { original_invoice_id: string; total_gross: Prisma.Decimal },
    dto: ReverseCreditNoteDto,
  ) {
    const paidOut = await sumPaidOutCredit(
      tx,
      tenantId,
      creditNote.original_invoice_id,
      creditNote.total_gross,
    );
    if (paidOut.isZero() || paidOut.toFixed(2) === dto.confirmedPayoutAmount) {
      return;
    }
    throw new ConflictException({
      code: 'CREDIT_NOTE_REVERSAL_PAYOUT_UNCONFIRMED',
      message: 'Money of this credit note was already paid out. Confirm it.',
    });
  }

  private async today(
    db: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
  ): Promise<string> {
    const timeZone = await resolveSiteTimeZone(db, tenantId, siteId);
    return calendarDateInTimeZone(new Date(), timeZone);
  }

  private async load(
    db: Prisma.TransactionClient,
    tenantId: string,
    id: string,
  ) {
    const creditNote = await db.creditNote.findFirst({
      where: { id, tenant_id: tenantId },
      include: {
        original_invoice: true,
        items: true,
        eInvoiceDocument: { select: { id: true } },
      },
    });
    if (!creditNote) {
      throw new NotFoundException('Credit note not found');
    }
    return creditNote;
  }
}
